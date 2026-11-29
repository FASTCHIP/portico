// Exercise the actual client-side elevation protocol against the disposable guest. Never accept arbitrary endpoints.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  Module = require("node:module"),
  { buildSync } = require("esbuild"),
  { Client } = require("ssh2"),
  assert = require("node:assert/strict");
const [dir, test] = process.argv.slice(2);
const base = path.join(os.homedir(), "AppData/Local/hermes/cache/scratch");
assert.equal(path.dirname(path.resolve(dir)), base);
assert(fs.existsSync(path.join(dir, "qa-overlay.qcow2")));
const f = JSON.parse(fs.readFileSync(path.join(dir, "fixture-private.json")));
assert.equal(f.host, "127.0.0.1");
assert(f.port > 1024);
function load(n) {
  const src = buildSync({
    entryPoints: [path.resolve(__dirname, "../../electron/agent", n)],
    platform: "node",
    bundle: true,
    external: ["electron", "ssh2"],
    write: false,
    format: "cjs",
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.filename = __filename;
  m.paths = module.paths;
  m._compile(src, __filename);
  return m.exports;
}
const { helperAction, enrollment } = load("elevation.ts"),
  { diagnostic } = load("ssh.ts");
(async () => {
  const c = new Client(),
    a = new AbortController();
  let reads = 0,
    ok = false,
    reason;
  try {
    await new Promise((r, j) => {
      c.on("error", j);
      c.once("ready", r);
      c.connect({
        host: f.host,
        port: f.port,
        username: f.user,
        password: f.password,
        authHandler: ["password"],
        hostVerifier: (k) => k.toString("base64") === f.key,
        readyTimeout: 8000,
      });
    });
    const ca = enrollment(
      fs.readFileSync(path.join(dir, test === "wrong_pin" ? "other.crt" : "helper.crt"), "utf8"),
    );
    const out =
      test === "direct_nopass"
        ? await diagnostic(c, "sudo.uid", a.signal)
        : await helperAction(
            c,
            "sudo.uid",
            ca,
            async () => {
              reads++;
              if (test === "cancel") {
                a.abort();
                return "";
              }
              return test === "wrong_password" ? "synthetic-wrong-only" : f.password;
            },
            () => {
              if (a.signal.aborted) throw Error("aborted");
            },
            a.signal,
          );
    ok = out.elevated === true;
  } catch (e) {
    reason = [
      "helper_unavailable",
      "revoked",
      "sudo_not_permitted_or_auth_required",
      "helper_timed_out",
      "invalid_helper_reply",
    ].includes(e.message)
      ? e.message
      : "other";
  } finally {
    c.destroy();
  }
  console.log(JSON.stringify({ test, ok, reads, reason }));
})().catch(() => {
  process.exitCode = 1;
});
