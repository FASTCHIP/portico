// Must execute before requiring the production main entrypoint. Never uses a working profile.
const { app } = require("electron"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
const scratch = process.env.TMPDIR || os.tmpdir();
const parent = path.join(os.homedir(), "AppData/Local/hermes/cache/scratch");
const root = process.platform === "win32" ? parent : scratch;
fs.mkdirSync(root, { recursive: true });
const base = fs.mkdtempSync(path.join(root, "portico-qa-"));
const profile = path.join(base, "profile");
fs.mkdirSync(profile);
for (const k of ["userData", "sessionData"]) app.setPath(k, profile);
app.setPath("temp", base);
const output = process.env.PORTICO_QA_OUTPUT || path.join(__dirname, "../../artifacts/security-qa");
fs.mkdirSync(output, { recursive: true });
module.exports = { base, profile, output };
