"use strict";
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  Module = require("node:module");
function load(rel) {
  const file = path.join(__dirname, "../..", rel);
  const { outputFiles } = require("esbuild").buildSync({
    entryPoints: [file],
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
  });
  const m = new Module(file, module);
  m.paths = module.paths;
  m._compile(outputFiles[0].text, file);
  return m.exports;
}
const { newMonitor, pollWindows } = load("electron/rdpMonitor.ts");
const { decodeCollector, collectorFailure } = load(
  "electron/rdpHostMetrics.ts",
);
const sample = {
  host: "FIXTURE",
  cpu: 0,
  ramTotal: 16384,
  ramUsed: 8192,
  volumes: [],
  gpu: [],
};
const tick = () => new Promise((r) => setImmediate(r));
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function fixture(host = "server.test") {
  const calls = [];
  let now = 10;
  const ctx = {
    platform: "win32",
    ready: true,
    current: () => true,
    now: () => now,
    approve: async (h) => {
      calls.push("ask:" + h);
      return true;
    },
    read: async (h) => {
      calls.push("read:" + h);
      return { ok: true, sample };
    },
  };
  return {
    m: newMonitor(host),
    ctx,
    calls,
    advance: (ms) => {
      now += ms;
    },
  };
}
test("closed, unsigned-in, and unsupported sessions do not ask consent or issue a query", async () => {
  const f = fixture();
  for (const [diff, code] of [
    [{ current: () => false }, "ended"],
    [{ ready: false }, "not-ready"],
    [{ platform: "linux" }, "platform"],
  ])
    assert.equal((await pollWindows(f.m, { ...f.ctx, ...diff })).code, code);
  assert.deepEqual(f.calls, []);
});
test("loopback and IP destinations never query the client or silently switch authentication", async () => {
  for (const [host, code] of [
    ["127.0.0.1", "loopback"],
    ["LOCALHOST.", "loopback"],
    ["[::1]", "loopback"],
    ["10.1.2.3", "dns-name"],
    ["[2001:db8::1]", "dns-name"],
    ["bad/name", "dns-name"],
  ]) {
    const f = fixture(host);
    assert.equal((await pollWindows(f.m, f.ctx)).code, code, host);
    assert.deepEqual(f.calls, []);
  }
});
test("declining collects nothing and permits an immediate explicit retry; later reads have a precise cooldown", async () => {
  const f = fixture();
  const first = await pollWindows(f.m, {
    ...f.ctx,
    approve: async () => false,
  });
  assert.equal(first.code, "declined");
  assert.deepEqual(f.calls, []);
  assert.deepEqual(await pollWindows(f.m, f.ctx), { ok: true, sample });
  assert.deepEqual(f.calls, ["ask:server.test", "read:server.test"]);
  f.advance(1250);
  assert.deepEqual(await pollWindows(f.m, f.ctx), {
    ok: false,
    code: "cooldown",
    retryAfterMs: 1750,
  });
  f.advance(1750);
  assert.equal((await pollWindows(f.m, f.ctx)).ok, true);
  assert.deepEqual(f.calls, [
    "ask:server.test",
    "read:server.test",
    "read:server.test",
  ]);
  const g = fixture();
  await pollWindows(g.m, g.ctx);
  assert.deepEqual(g.calls, ["ask:server.test", "read:server.test"]);
});
test("concurrent click cannot start a second prompt; closing during consent never runs the collector", async () => {
  const f = fixture(),
    g = deferred();
  let live = true,
    asks = 0;
  const ctx = {
    ...f.ctx,
    current: () => live,
    approve: async () => {
      asks++;
      return g.promise;
    },
  };
  const first = pollWindows(f.m, ctx);
  await tick();
  assert.equal((await pollWindows(f.m, ctx)).code, "busy");
  live = false;
  g.resolve(true);
  assert.equal((await first).code, "ended");
  assert.equal(asks, 1);
  assert.deepEqual(f.calls, []);
});
test("closing during collection discards a successful sample and never authorizes a replacement", async () => {
  const f = fixture(),
    g = deferred();
  let live = true;
  const ctx = { ...f.ctx, current: () => live, read: async () => g.promise };
  const p = pollWindows(f.m, ctx);
  await tick();
  assert.equal((await pollWindows(f.m, ctx)).code, "busy");
  live = false;
  g.resolve({ ok: true, sample });
  assert.equal((await p).code, "ended");
  const replacement = fixture();
  await pollWindows(replacement.m, replacement.ctx);
  assert.equal(replacement.calls[0], "ask:server.test");
});
test("a collector failure remains distinguishable from an IPC refusal; unexpected errors stay private", async () => {
  const f = fixture();
  assert.deepEqual(
    await pollWindows(f.m, {
      ...f.ctx,
      read: async () => ({ ok: false, code: "access" }),
    }),
    { ok: false, code: "access" },
  );
  f.advance(3000);
  const result = await pollWindows(f.m, {
    ...f.ctx,
    read: async () => {
      throw Error("fixture-private-detail");
    },
  });
  assert.deepEqual(result, { ok: false, code: "collector" });
  assert(!JSON.stringify(result).includes("fixture-private-detail"));
});
test("only known PowerShell exit codes are translated; no raw stderr is returned", () => {
  for (const [code, expected] of [
    [21, "access"],
    [22, "kerberos"],
    [23, "transport"],
    [24, "timeout"],
    [25, "session"],
    [26, "query"],
    [27, "dns"],
    [1, "collector"],
  ])
    assert.deepEqual(collectorFailure({ code, stderr: "private content" }), {
      ok: false,
      code: expected,
    });
  assert.equal(collectorFailure({ killed: true }).code, "timeout");
  assert.equal(
    collectorFailure({ code: 1, stderr: "PSSecurityException: private" }).code,
    "script-policy",
  );
});
test("missing or invalid counters are not zero, valid zeros survive, and arbitrary properties never leave main", () => {
  const v = decodeCollector(
    JSON.stringify({
      ...sample,
      cpu: null,
      private: "redacted",
      volumes: [{ name: "C:", free: 0, size: 400, read: null, write: 0 }],
      gpu: [],
    }),
  );
  assert.equal(v.ok, true);
  assert.equal(v.sample.cpu, null);
  assert.equal(v.sample.volumes[0].read, null);
  assert.equal(v.sample.volumes[0].free, 0);
  assert.equal(v.sample.volumes[0].latencyMs, null);
  assert(!("private" in v.sample));
  for (const invalid of ["garbage", '{"cpu":0}', "null"])
    assert.equal(decodeCollector(invalid).code, "collector");
});
