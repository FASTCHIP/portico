// Run built production code and capture machine-readable evidence. Windows UI and PuTTY/RDP adapters are exercised on Windows.
const fs = require("node:fs"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../.."),
  out = path.resolve(process.env.PORTICO_QA_OUTPUT || path.join(root, "artifacts/security-qa"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) =>
      !k.startsWith("PORTICO_") &&
      !k.startsWith("MOBADECK_") &&
      k !== "ELECTRON_RUN_AS_NODE" &&
      k !== "VITE_DEV_SERVER_URL",
  ),
);
env.PORTICO_QA_OUTPUT = out;
fs.mkdirSync(out, { recursive: true });
const result = { platform: process.platform, started: new Date().toISOString(), checks: {}, passed: false };
function run(name, exe, args) {
  const r = spawnSync(exe, args, { cwd: root, env, encoding: "utf8", timeout: 110000, windowsHide: true });
  const log = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(out, name + ".log"), log);
  process.stdout.write(log);
  assert.equal(r.status, 0, r.error?.message || name + " failed");
  return log;
}
try {
  const log = run("state", process.execPath, ["--test", "scripts/security-qa/state.test.cjs"]);
  const pass = Number(/pass (\d+)/.exec(log)?.[1]);
  assert(pass > 0 && /fail 0/.test(log));
  result.checks.state = pass;
  for (const n of process.platform === "win32" ? ["integration", "adapters"] : ["integration"]) {
    run(n, require("electron"), [path.join(__dirname, n + ".cjs")]);
    const r = JSON.parse(fs.readFileSync(path.join(out, n + ".json")));
    assert(r.completed && r.checks.length && r.checks.every((x) => x.pass));
    result.checks[n] = r.checks.length;
  }
  result.passed = true;
} finally {
  result.ended = new Date().toISOString();
  fs.writeFileSync(path.join(out, "security-qa.json"), JSON.stringify(result, null, 2));
}
