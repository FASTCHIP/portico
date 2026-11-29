"use strict";
// No real registry, desktop RDP process or clipboard access. All SSH peers owned by this process.
const { app, BrowserWindow, dialog, ipcMain } = require("electron"),
  { EventEmitter } = require("node:events"),
  cp = require("node:child_process"),
  crypto = require("node:crypto"),
  path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const { base, profile, output } = require("./env.cjs"),
  host = "127.0.0.1";
const results = { checks: [], observations: {} };
const save = () => fs.writeFileSync(path.join(output, "adapters.json"), JSON.stringify(results, null, 2));
const check = (name, cond, detail = {}) => {
  results.checks.push({ name, pass: !!cond, ...detail });
  console.log(cond ? "PASS" : "FAIL", name);
  save();
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, tag, ms = 7000) {
  const begin = Date.now();
  while (Date.now() - begin < ms) {
    const a = await f();
    if (a) return a;
    await pause(35);
  }
  throw Error("timeout: " + tag);
}
const tmp = fs.mkdtempSync(path.join(base, "adapter-files-"));
app.setPath("temp", tmp);
let rdp,
  simulateError = false,
  regCalled = 0,
  allowHuman = false,
  flags = [],
  peer;
const key = "HKCU\\Software\\SimonTatham\\PuTTY\\Sessions";
const raw = [
  "HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Sample%20box",
  "    HostName    REG_SZ    fixture.invalid",
  "    PortNumber    REG_DWORD    0x8ae",
  "    Protocol    REG_SZ    ssh",
  "    UserName    REG_SZ    sample",
  "HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Other",
  "    HostName    REG_SZ    other.invalid",
  "    Protocol    REG_SZ    telnet",
].join("\r\n");
const realSpawn = cp.spawn;
cp.spawn = (file, args, opts) => {
  if (file !== "mstsc.exe") return realSpawn(file, args, opts);
  assert.equal(args.length, 1);
  const filePath = args[0];
  assert.equal(path.dirname(filePath), tmp);
  rdp = { body: fs.readFileSync(filePath, "utf8"), filePath, noShell: opts.shell !== true };
  const e = new EventEmitter();
  e.unref = () => {};
  process.nextTick(() =>
    simulateError ? e.emit("error", Error("simulated missing client")) : e.emit("spawn"),
  );
  return e;
};
cp.execSync = (cmd) => {
  assert.equal(cmd, `reg query "${key}" /s`);
  regCalled++;
  return raw;
};
dialog.showMessageBoxSync = (_w, o) => {
  const enc = peer?.pins[`${host}:${peer.targetPort}`];
  const fp =
    enc &&
    "SHA256:" +
      crypto.createHash("sha256").update(Buffer.from(enc, "base64")).digest("base64").replace(/=+$/, "");
  const correct = !!fp && o.detail.includes(fp) && o.defaultId === 1 && o.cancelId === 1;
  flags.push(correct);
  return allowHuman && correct ? 0 : 1;
};
require("../../dist-electron/main.js");
const timer = setTimeout(() => {
  results.abort = "watchdog";
  save();
  app.exit(4);
}, 45000);
app.whenReady().then(async () => {
  try {
    assert.equal(path.resolve(app.getPath("userData")), path.resolve(profile));
    peer = await require("./fixture.cjs").start();
    const w = BrowserWindow.getAllWindows()[0].webContents;
    const run = async (s) => {
        try {
          return await w.executeJavaScript(s, true);
        } catch (e) {
          throw Error("UI evaluation failed: " + String(e.message) + " [" + s.slice(0, 45) + "]");
        }
      },
      q = JSON.stringify;
    const call = (name, ...a) => run(`window.portico.${name}(${a.map(q).join(",")})`);
    const click = (s) => run(`document.querySelector(${q(s)}).click()`);
    const byText = (sel, t) =>
      run(`[...document.querySelectorAll(${q(sel)})].find(e=>e.textContent.trim()===${q(t)}).click()`);
    await until(() => run('!!document.querySelector(".connections-tree")').catch(() => false), "home");
    await run(`if(document.documentElement.lang!=="en")document.querySelector("#ui-language").click()`);
    const cfg = {
      host,
      port: peer.targetPort,
      username: "fixture",
      auth: "password",
      password: peer.password,
    };
    const saved = async (id, protocol, cfg) => {
      await call("profiles.save", { id, name: id, protocol, cfg });
      return id;
    };
    const sshId = await saved("pinned", "ssh", cfg);
    const denied = await call("ssh.connect", "first", sshId);
    check(
      "New SSH host: Cancel aborts before authentication",
      !denied.ok && flags.length === 1 && flags[0] && !peer.telemetry.methods.length,
    );
    allowHuman = true;
    const allowed = await call("ssh.connect", "second", sshId);
    const cache = JSON.parse(fs.readFileSync(path.join(profile, "known_hosts.json"), "utf8"));
    check(
      "First-use SSH prompt displays the fixture fingerprint and stores the approved key",
      allowed.ok &&
        flags.length === 2 &&
        flags.every(Boolean) &&
        cache[`${host}:${peer.targetPort}`] === peer.pins[`${host}:${peer.targetPort}`],
    );
    allowHuman = false;
    const pinned = await call("ssh.connect", "third", sshId);
    check("Reconnect to a known SSH host without a new prompt", pinned.ok && flags.length === 2);
    await call("ssh.disconnect", "second");
    await call("ssh.disconnect", "third");
    check("Embedded RDP surface replaces removed external launcher",await run(`typeof window.portico.rdp.connect==='undefined' && typeof window.portico.rdp.start==='function'`));
    const openImport=()=>click('#topbar-import');await openImport();
    const scan = () =>
      run(
        `[...document.querySelectorAll('.import-row button')].find(e=>e.textContent.includes('PuTTY')).click()`,
      );
    await scan();
    await until(
      () => run(`document.querySelector('.import-preview')?.textContent.includes('Sample box')`),
      "registry fixture",
    );
    await byText(".modal-buttons button", "Import 1 sessions");
    await until(
      () =>
        run(`window.portico.profiles.list().then(r=>r.sessions.filter(s=>s.name==='Sample box').length===1)`),
      "import persisted",
    );
    const imported = await run(
      `window.portico.profiles.list().then(r=>r.sessions.find(s=>s.name==='Sample box'))`,
    );
    check(
      "PuTTY fixture import through visible UI: parsed port, decoded name, SSH only",
      regCalled === 1 &&
        imported.name === "Sample box" &&
        imported.cfg.port === 2222 &&
        imported.cfg.username === "sample" &&
        imported.protocol === "ssh" &&
        imported.cfg.auth === "agent",
    );
    await until(() => run(`!document.querySelector('.import-modal')`), "first import closed");
    await openImport();
    await scan();
    await until(() => run(`!!document.querySelector('.import-preview')`), "duplicate preview");
    await byText(".modal-buttons button", "Import 1 sessions");
    await until(() => run(`!document.querySelector('.import-modal')`), "duplicate import closed");
    check(
      "PuTTY re-import skips duplicates",
      await run(
        `window.portico.profiles.list().then(r=>r.sessions.filter(s=>s.name==='Sample box').length===1)`,
      ),
    );
    // Simulate variable list latency using two in-memory listings; no file operation is performed.
    for (const c of ["ssh:connect", "sftp:list"]) ipcMain.removeHandler(c);
    const ids = new Map();
    let sendAlpha;
    ipcMain.handle("ssh:connect", (_e, id, cfg) => {
      ids.set(id, cfg);
      return { ok: true };
    });
    const listing = (tag) => ({
      path: "/" + tag,
      entries: [{ name: tag + ".txt", isDir: false, size: 1, mtime: 0, longname: tag }],
    });
    ipcMain.handle("sftp:list", (_e, id) =>
      ids.get(id) === "alpha"
        ? new Promise((r) => {
            sendAlpha = () => r(listing("alpha"));
          })
        : listing("bravo"),
    );
    const seed = ["alpha", "bravo"].map((id) => ({
      id,
      name: id,
      protocol: "ssh",
      cfg: { host: "127.0.0.1", username: id, port: 1, auth: "agent" },
    }));
    for (const draft of seed) await call("profiles.save", draft);
    const loaded = new Promise((r) => w.once("did-finish-load", r));
    w.reload();
    await loaded;
    await until(
      () =>
        run(
          `!!document.querySelector('.home-session')&&[...document.querySelectorAll('.home-session')].some(e=>e.textContent.includes('bravo'))`,
        ).catch(() => false),
      "seed available",
    );
    const selectHome = (n) =>
      run(
        `[...document.querySelectorAll('.home-session')].find(b=>b.textContent.trim().split(/\\s+/).includes(${q(n)})).click()`,
      );
    await selectHome("alpha");
    await until(() => ids.size === 1, "first view");
    await click('button[title="Home tab"]');
    await selectHome("bravo");
    await until(() => ids.size === 2, "second view");
    await byText(".tab-title", "alpha");
    await click('button[aria-label="Sftp"]');
    await until(() => typeof sendAlpha === "function", "first directory pending");
    await byText(".tab-title", "bravo");
    await until(
      () => run(`document.querySelector('.sftp-name')?.textContent==='bravo.txt'`),
      "new tab result",
    );
    sendAlpha();
    const flushed = new Promise((r) => setTimeout(r, 200));
    await flushed;
    await run(`new Promise(r=>queueMicrotask(()=>r(true)))`);
    results.observations.sftp_after_tab_switch = await run(
      `({active:document.querySelector('.tab.active .tab-title').textContent,displayed:document.querySelector('.sftp-name').textContent,directory:document.querySelector('.sftp-pathrow input').value})`,
    );
    const actual = results.observations.sftp_after_tab_switch;
    check(
      "SFTP ignores an older reply from a different tab",
      actual.active === "bravo" && actual.displayed === "bravo.txt" && actual.directory === "/bravo",
    );
    // Simulate storage failure at the IPC boundary, not in React: Save & Connect must not close or connect.
    ipcMain.removeHandler("profiles:save");
    ipcMain.handle("profiles:save", () => {
      throw Error("QA storage unavailable");
    });
    const prior = ids.size;
    await click('button[title="Start a new session"]');
    await run(
      `(()=>{const fill=(sel,value)=>{const e=document.querySelector(sel);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));};fill('input[placeholder="hostname or IP"]','127.0.0.1');fill('.form-grid input:not([type]):not([placeholder])','demo');})()`,
    );
    await byText(".modal-buttons button", "Save & Connect");
    await until(() => run(`!!document.querySelector('.modal [role="alert"]')`), "visible save failure");
    check(
      "Save & Connect keeps editor open, exposes failure and starts no connection",
      ids.size === prior &&
        (await run(
          `document.querySelector('.modal [role="alert"]').textContent.includes('QA storage unavailable')`,
        )),
    );
    results.completed = true;
    save();
    console.log("ADAPTERS_DONE", results.checks.length, JSON.stringify(results.observations));
  } catch (e) {
    results.abort = e.message;
    save();
    console.log("ADAPTERS_ABORT", e.stack);
  } finally {
    peer?.close();
    clearTimeout(timer);
    setTimeout(() => app.exit(results.completed && results.checks.every((x) => x.pass) ? 0 : 2), 100);
  }
});
