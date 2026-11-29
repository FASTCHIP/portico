// Optional before/after upgrade test: point QA_LEGACY_APP at a disposable copy of Portico 0.1.0.
// Only a new scratch profile is ever opened. Never use this host with an existing profile.
const { app, BrowserWindow } = require("electron"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const args = process.argv,
  root = path.resolve(args[args.indexOf("--qa-profile") + 1]),
  part = args[args.indexOf("--qa-phase") + 1],
  appRoot = path.resolve(args[args.indexOf("--qa-app") + 1]);
const allowed =
  process.platform === "win32"
    ? path.join(os.homedir(), "AppData/Local/hermes/cache/scratch")
    : process.env.TMPDIR || os.tmpdir();
if (
  path.dirname(root) !== path.resolve(allowed) ||
  !/^portico-migrate-[\w-]+$/.test(path.basename(root)) ||
  !["seed", "verify"].includes(part)
)
  throw Error("Refuse non-QA profile");
const profile = path.join(root, "profile"),
  renderer = path.join(root, "dist"),
  html = path.join(renderer, "index.html");
if (part === "seed") {
  assert(!fs.existsSync(profile));
  fs.mkdirSync(profile);
  fs.mkdirSync(renderer);
  fs.writeFileSync(html, "<!doctype html><title>Disposable upgrade test</title>");
} else {
  assert(fs.existsSync(path.join(root, "seeded.json")));
  fs.cpSync(path.join(appRoot, "dist"), renderer, { recursive: true });
}
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.setPath("temp", root);
const literal = "enc2:literal-test-value";
const timer = setTimeout(() => {
  console.error("MIGRATION_WATCHDOG");
  app.exit(7);
}, 45000);
app.whenReady().then(async () => {
  try {
    const w = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(appRoot, "dist-electron/preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const { ipcMain, safeStorage } = require("electron");
    if (part === "seed") {
      const v = "enc2:" + safeStorage.encryptString(literal).toString("base64");
      await w.loadFile(html);
      const draft = {
        id: "old",
        name: "Legacy fixture",
        protocol: "ssh",
        cfg: { host: "127.0.0.1", username: "fixture", port: 22, auth: "password", password: v },
      };
      await w.webContents.executeJavaScript(
        `localStorage.setItem('portico.sessions',${JSON.stringify(JSON.stringify([draft]))});localStorage.setItem('portico.folders','["Empty"]');localStorage.setItem('portico.macros',JSON.stringify([{id:'old-macro',name:'Old macro',data:'migration marker'}]));`,
      );
      fs.writeFileSync(
        path.join(root, "seeded.json"),
        JSON.stringify({ version: process.versions.electron }),
      );
    } else {
      // Same file:// origin/path and same profile. Test adapter binds exactly the production broker implementation.
      const { buildSync } = require("esbuild"),
        Module = require("node:module");
      const code = buildSync({
        entryPoints: [path.join(appRoot, "electron/profiles.ts")],
        bundle: true,
        platform: "node",
        format: "cjs",
        external: ["electron"],
        write: false,
      }).outputFiles[0].text;
      const m = new Module("migration", module);
      m.paths = module.paths;
      m._compile(code, __filename);
      const db = new m.exports.Profiles(path.join(profile, "profiles-v1.json"));
      ipcMain.handle("profiles:init", (_e, legacy) => db.run(() => db.init(legacy)));
      ipcMain.handle("profiles:list", () => db.run(() => db.snapshot()));
      await w.loadFile(html);
      let state;
      for (let i = 0; i < 200; i++) {
        try {
          state = await db.run(() => db.snapshot());
          if (
            state.sessions.length &&
            (await w.webContents.executeJavaScript("localStorage.getItem('portico.sessions')===null"))
          )
            break;
        } catch {}
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.equal(state?.sessions[0]?.id, "old");
      assert(state.sessions[0].cfg.hasPassword);
      assert(!("password" in state.sessions[0].cfg));
      assert.deepEqual(state.extraFolders, ["Empty"]);
      assert.equal(state.macros[0].id, "old-macro");
      assert.equal((await db.forConnection("old", "ssh")).password, literal);
      assert.equal(await db.forPlayback("old-macro"), "migration marker");
      assert(
        await w.webContents.executeJavaScript(
          "['sessions','folders','macros'].every(k=>localStorage.getItem('portico.'+k)===null)",
        ),
      );
      const disk = fs.readFileSync(path.join(profile, "profiles-v1.json"), "utf8");
      assert(!disk.includes(literal) && !disk.includes("migration marker"));
      const reopened = new m.exports.Profiles(path.join(profile, "profiles-v1.json"));
      await reopened.init({ sessions: null, folders: null, macros: null });
      assert.equal((await reopened.forConnection("old", "ssh")).password, literal);
      fs.writeFileSync(
        path.join(root, "upgrade.json"),
        JSON.stringify(
          {
            pass: true,
            from: JSON.parse(fs.readFileSync(path.join(root, "seeded.json"))).version,
            to: process.versions.electron,
            oldPasswordResolvedInMain: true,
            legacyKeysRemoved: true,
            reopen: true,
          },
          null,
          2,
        ),
      );
    }
    clearTimeout(timer);
    console.log("MIGRATION_PASS", part, process.versions.electron);
    await w.webContents.session.flushStorageData();
    app.quit();
  } catch (e) {
    console.error("MIGRATION_FAIL", e.stack);
    clearTimeout(timer);
    app.exit(2);
  }
});
