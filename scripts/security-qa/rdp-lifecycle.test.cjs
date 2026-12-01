// Drive the real rdp:start/stop handlers with a deferred profile read and an inert launcher.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const path = require("node:path");
const Module = require("node:module");
const { buildSync } = require("esbuild");
const js = buildSync({
  entryPoints: [path.join(__dirname, "../../electron/rdp.ts")],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  external: ["electron", "./security/ipcGuard", "./rdpHostMetrics"],
}).outputFiles[0].text;
function fixture() {
  const handlers = new Map(),
    reads = [],
    children = [];
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send() {} } };
  const spawn = () => {
    const c = new EventEmitter();
    c.stdin = new PassThrough();
    c.stdout = new PassThrough();
    c.killed = false;
    c.kill = () => {
      if (!c.killed) {
        c.killed = true;
        c.emit("close");
      }
      return true;
    };
    children.push(c);
    return c;
  };
  const mod = new Module(__filename, module);
  mod.paths = module.paths;
  const req = mod.require.bind(mod);
  mod.require = (name) =>
    ({
      electron: {},
      "./security/ipcGuard": { handle: (k, f) => handlers.set(k, f) },
      "./rdpHostMetrics": {},
      child_process: { spawn },
      "node:child_process": { spawn },
      fs: { existsSync: () => true },
      "node:fs": { existsSync: () => true },
    })[name] ?? req(name);
  mod._compile(js, __filename);
  mod.exports.registerRdp(
    {
      run: (f) => Promise.resolve().then(f),
      forConnection: () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
    },
    () => win,
  );
  const cfg = { host: "127.0.0.1", port: 3389, username: "qa", password: "inert-qa" };
  return {
    children,
    reads,
    cfg,
    start: (id) => handlers.get("rdp:start")({}, id, "profile", ""),
    stop: (id) => handlers.get("rdp:stop")({}, id),
    stopAll: mod.exports.stopRdp,
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
test("closing a tab while its stored profile is loading never launches a client", async (t) => {
  const f = fixture();
  t.after(f.stopAll);
  const p = f.start("r1");
  await tick();
  assert.equal(f.reads.length, 1);
  f.stop("r1");
  f.reads[0].resolve(f.cfg);
  await p.catch(() => {});
  assert.equal(f.children.length, 0);
});
test("a cancelled start cannot launch or release the replacement with the same tab id", async (t) => {
  const f = fixture();
  t.after(f.stopAll);
  const first = f.start("r1");
  await tick();
  f.stop("r1");
  const second = f.start("r1");
  await tick();
  f.reads[0].resolve(f.cfg);
  await first.catch(() => {});
  assert.equal(f.children.length, 0);
  await assert.rejects(f.start("r1"), /Invalid session/);
  f.reads[1].resolve(f.cfg);
  assert.equal(await second, true);
  f.stop("r1");
  assert.equal(f.children[0].killed, true);
});
test("pending starts count toward the limit; window shutdown cancels all of them", async (t) => {
  const f = fixture();
  t.after(f.stopAll);
  const pending = Array.from({ length: 8 }, (_, i) => f.start("r" + i).catch(() => false));
  await tick();
  const ninth = f.start("extra").then(
    () => false,
    () => true,
  );
  await tick();
  const seen = f.reads.length;
  f.stopAll();
  for (const x of f.reads) x.resolve(f.cfg);
  const rejected = await ninth;
  await Promise.all(pending);
  assert.equal(seen, 8);
  assert.equal(rejected, true);
  assert.equal(f.children.length, 0);
});
test("a failed profile read does not reserve a slot permanently", async (t) => {
  const f = fixture();
  t.after(f.stopAll);
  const failed = f.start("tab");
  await tick();
  f.reads[0].reject(Error("profile unavailable"));
  await assert.rejects(failed, /profile unavailable/);
  const later = f.start("tab");
  await tick();
  f.reads[1].resolve(f.cfg);
  assert.equal(await later, true);
  f.stopAll();
  assert.equal(f.children[0].killed, true);
});
