// Optional cross-version regression. Example: npm run test:upgrade -- E:\disposable\portico-old
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");
if (!process.argv[2])
  throw Error("Pass the path to a separate installed Portico 0.1.0 / Electron 33.4.11 copy");
const old = fs.realpathSync(process.argv[2]);
assert.notEqual(old, root);
assert.equal(require(path.join(old, "package.json")).name, "portico");
assert.equal(require(path.join(old, "node_modules/electron/package.json")).version, "33.4.11");
const scratch =
  process.platform === "win32"
    ? path.join(os.homedir(), "AppData/Local/hermes/cache/scratch")
    : process.env.TMPDIR || os.tmpdir();
fs.mkdirSync(scratch, { recursive: true });
const disposable = fs.mkdtempSync(path.join(scratch, "portico-migrate-"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) =>
      !k.startsWith("PORTICO_") &&
      !k.startsWith("MOBADECK_") &&
      k !== "ELECTRON_RUN_AS_NODE" &&
      k !== "VITE_DEV_SERVER_URL",
  ),
);
for (const [app, phase] of [
  [old, "seed"],
  [root, "verify"],
]) {
  const exe = require(path.join(app, "node_modules/electron"));
  const r = spawnSync(
    exe,
    [path.join(__dirname, "migration.cjs"), "--qa-phase", phase, "--qa-profile", disposable, "--qa-app", app],
    { cwd: root, env, timeout: 65000, stdio: "inherit" },
  );
  assert.equal(r.status, 0, phase + " did not finish");
}
const result = JSON.parse(fs.readFileSync(path.join(disposable, "upgrade.json")));
assert(result.pass);
const out = path.resolve(process.env.PORTICO_QA_OUTPUT || path.join(root, "artifacts/security-qa"));
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "upgrade.json"), JSON.stringify(result, null, 2));
console.log("CROSS_VERSION_PASS", result.from, "->", result.to);
