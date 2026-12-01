"use strict";
const { app, BrowserWindow, dialog } = require("electron"),
  net = require("node:net"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict"),
  { once } = require("node:events");
const { base, profile, output } = require("./env.cjs");
const dir = fs.mkdtempSync(path.join(base, "files-"));
const out = path.join(output, "integration.json");
const result = { checks: [], observations: {} };
const save = () => fs.writeFileSync(out, JSON.stringify(result, null, 2));
const check = (name, ok, meta = {}) => {
  result.checks.push({ name, pass: !!ok, ...meta });
  console.log(ok ? "PASS" : "FAIL", name, JSON.stringify(meta));
  save();
};
const sleep = (x) => new Promise((r) => setTimeout(r, x));
const until = async (f, label, limit = 10000) => {
  const t = Date.now();
  while (Date.now() - t < limit) {
    const v = await f();
    if (v) return v;
    await sleep(60);
  }
  throw Error("Timeout: " + label);
};
let peer, w, run, dbg, keyFile;
const q = JSON.stringify;
const call = (method, ...args) => run("window.portico." + method + "(" + args.map(q).join(",") + ")");
const act = (sel) => run(`document.querySelector(${q(sel)}).click()`);
const btnText = (txt) =>
  run(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes(${q(txt)})).click()`);
const fill = (label, value) =>
  run(
    `(()=>{const e=document.querySelector(${q(label)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${q(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
const sockets = new Set();
async function sockAt(port) {
  const s = net.connect(port, "127.0.0.1");
  sockets.add(s);
  s.on("error", () => {});
  s.on("close", () => sockets.delete(s));
  await once(s, "connect");
  return s;
}
async function exchange(s, message) {
  const r = once(s, "data");
  s.write(message);
  return (await r)[0];
}
function hash(b) {
  return crypto.createHash("sha256").update(b).digest("hex");
}
const watchdog = setTimeout(() => {
  result.abort = "integration watchdog";
  save();
  app.exit(4);
}, 70000);
// Production main/preload/renderer; only native file dialogs are selected by the fixture.
let destination = null;
dialog.showSaveDialog = async () =>
  destination ? { canceled: false, filePath: destination } : { canceled: true };
dialog.showMessageBoxSync = () => 1;
let uploadFile,
  replaceConfirm = false;
dialog.showMessageBox = async () => ({response: replaceConfirm ? 1 : 0});
dialog.showOpenDialog = async (_w, o) => ({
  canceled: false,
  filePaths: [o.properties.includes("openDirectory") ? dir : uploadFile],
});
// Optional release QA: env.cjs has already selected an isolated profile. No hook in production main.
require(process.env.PORTICO_QA_APP_MAIN ? path.resolve(process.env.PORTICO_QA_APP_MAIN) : "../../dist-electron/main.js");
app.whenReady().then(async () => {
  try {
    assert.equal(path.resolve(app.getPath("userData")), path.resolve(profile));
    peer = await require("./fixture.cjs").start();
    fs.writeFileSync(path.join(profile, "known_hosts.json"), JSON.stringify(peer.pins));
    keyFile = path.join(dir, "ephemeral-key");
    fs.writeFileSync(keyFile, peer.userKey, { mode: 0o600 });
    w = BrowserWindow.getAllWindows()[0].webContents;
    run = (expr) => w.executeJavaScript(expr, true).catch(()=>{throw Error("UI action failed: "+expr.replace(/window\.portico.*/,"IPC").slice(0,150))});
    await until(() => run('!!document.querySelector(".connections-tree")').catch(() => false), "home");
    await run(`if(document.documentElement.lang!=="en")document.querySelector("#ui-language").click()`);
    const prefs = w.getLastWebPreferences();
    check(
      "production window isolation",
      prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.webviewTag,
    );
    check(
      "bundled page loaded with CSP",
      w.getURL().startsWith("file:") &&
        (await run(`!!document.querySelector('meta[http-equiv="Content-Security-Policy"]')`)),
    );
    const cfg = {
      host: peer.HOST,
      port: peer.targetPort,
      username: "fixture",
      auth: "password",
      password: peer.password,
    };
    const end = async (id) => {
      await call("ssh.disconnect", id);
    };
    const profileFor = async (id, c) => {
      await call("profiles.save", { id, name: id, protocol: "ssh", cfg: c });
      return id;
    };
    const direct = await profileFor("direct", cfg);
    const jump = await profileFor("jump", { ...cfg, jump: { ...cfg, port: peer.jumpPort } });
    const r = await call("ssh.connect", "qa-direct", direct);
    check(
      "SSH password and pinned host",
      r.ok === true && peer.telemetry.methods.includes("target:password"),
    );
    assert(r.ok, r.error);
    await run(
      `window.qaData='';window.qaOff=window.portico.ssh.onData((id,v)=>{if(id==='qa-direct')window.qaData+=v;});void 0;`,
    );
    await call("ssh.write", "qa-direct", "PING\n");
    await until(() => run(`window.qaData.includes('QA PONG')`), "SSH marker");
    check("SSH interactive input and output", peer.telemetry.queries.includes("target"));
    const k = await call(
      "ssh.connect",
      "qa-key",
      await profileFor("key", {
        host: peer.HOST,
        port: peer.targetPort,
        username: "fixture",
        auth: "key",
        privateKeyPath: keyFile,
      }),
    );
    check("SSH ephemeral Ed25519 key", k.ok === true && peer.telemetry.methods.includes("target:publickey"));
    const j = await call("ssh.connect", "qa-jump", jump);
    check(
      "SSH via independently pinned loopback jump",
      j.ok === true && peer.telemetry.methods.includes("jump:password") && peer.telemetry.shells.target >= 3,
    );
    const list = await call("sftp.list", "qa-direct", ".");
    check("SFTP directory listing", list.entries?.some((x) => x.name === "welcome.txt") && list.path === "/");
    const lp = path.join(dir, "welcome.txt");
    const d1 = await call("sftp.download", "qa-direct", "/", "welcome.txt");
    const d2 = await call("sftp.download", "qa-direct", "/", "welcome.txt");
    for(const d of [d1,d2]) {assert(!d.error,d.error);assert(typeof d.path==='string' && path.dirname(d.path)===dir,'download must reach the chosen fixture directory');}
    const a = fs.readFileSync(d1.path),
      b = fs.readFileSync(d2.path);
    check(
      "SFTP download byte equality and non-overwrite",
      d1.path !== d2.path && a.equals(peer.files.get("/welcome.txt")) && a.equals(b),
      { bytes: a.length, sha256: hash(a) },
    );
    const localUpload = path.join(dir, "upload.txt");
    const data = Buffer.from("QA upload → SFTP.\n");
    fs.writeFileSync(localUpload, data);
    uploadFile = localUpload;
    const up = await call("sftp.upload", "qa-direct", "/");
    assert(!up.error, up.error);
    check(
      "SFTP upload through production IPC",
      up.bytes === data.length && peer.files.get("/upload.txt")?.equals(data),
      { bytes: up.bytes },
    );
    const start = async (type, port) =>
      call("tunnel.start", {
        id: "qa-" + type,
        sessionId: "qa-direct",
        type,
        bindHost: peer.HOST,
        bindPort: port,
        destHost: peer.HOST,
        destPort: peer.echoPort,
      });
    const loc = await peer.free();
    const lr = await start("local", loc);
    assert(lr.ok, lr.error);
    const ls = await sockAt(loc);
    check("Local forwarding roundtrip", (await exchange(ls, Buffer.from("LOCAL"))).toString() === "LOCAL");
    const closed = once(ls, "close");
    await call("tunnel.stop", "qa-local");
    await closed;
    check("Stop closes previously established forwarding socket", ls.destroyed);
    const dyn = await peer.free();
    const dy = await start("dynamic", dyn);
    assert(dy.ok, dy.error);
    const ds = await sockAt(dyn);
    const greeting = await exchange(ds, Buffer.from([5, 1, 0]));
    assert(greeting.equals(Buffer.from([5, 0])));
    const ack = await exchange(
      ds,
      Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, peer.echoPort >> 8, peer.echoPort & 255]),
    );
    assert.equal(ack[1], 0);
    check(
      "SOCKS5 authorized loopback fixture roundtrip",
      (await exchange(ds, Buffer.from("DYNAMIC"))).toString() === "DYNAMIC",
    );
    ds.destroy();
    await call("tunnel.stop", "qa-dynamic");
    const restricted = await call("tunnel.start", {
      id: "restricted",
      sessionId: "qa-direct",
      type: "dynamic",
      bindHost: "0.0.0.0",
      bindPort: dyn,
    });
    check(
      "Non-loopback listener is rejected before binding",
      !restricted.ok && restricted.error.includes("loopback"),
    );
    const delayed = await peer.free();
    assert((await start("dynamic", delayed)).ok);
    const slow = await sockAt(delayed);
    await exchange(slow, Buffer.from([5, 1, 0]));
    let go;
    peer.gate.dynamic = (fn) => {
      go = fn;
    };
    const chunks = [];
    slow.on("data", (b) => chunks.push(b));
    slow.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, peer.echoPort >> 8, peer.echoPort & 255]));
    await until(() => go, "delayed peer request");
    slow.write("waiting-bytes");
    await sleep(80);
    go();
    await until(() => Buffer.concat(chunks).includes(Buffer.from("waiting-bytes")), "deferred SOCKS payload");
    check(
      "SOCKS preserves data sent while SSH forward is pending",
      Buffer.concat(chunks).subarray(10).toString() === "waiting-bytes",
    );
    slow.destroy();
    peer.gate.dynamic = null;
    await call("tunnel.stop", "qa-dynamic");
    const rr = await start("remote", peer.remotePort);
    assert(rr.ok, rr.error);
    const rs = await sockAt(peer.remotePort);
    check("Remote forwarding roundtrip", (await exchange(rs, Buffer.from("REMOTE"))).toString() === "REMOTE");
    rs.destroy();
    await end("qa-direct");
    await until(async () => !(await call("tunnel.list")).length, "tunnel cleanup");
    check("SSH disconnect removes owned tunnels", (await call("tunnel.list")).length === 0);
    await end("qa-jump");
    await end("qa-key");
    // Normal user path: save a synthetic connection via form; real File object through bundled preload.
    await act('button[title="Start a new session"]');
    await until(() => run('!!document.querySelector(".form-grid")'), "editor");
    await fill('input[placeholder="hostname or IP"]', peer.HOST);
    await fill('.form-grid input[type="number"]', String(peer.targetPort));
    await fill("#connection-user", "fixture");
    await fill('.form-grid input[type="password"]', peer.password);
    await btnText("Save & Connect");
    await until(() => peer.telemetry.shells.target >= 4, "UI SSH connect");
    await act('button[aria-label="Sftp"]');
    await until(() => run(`document.querySelector('.sftp-name')?.textContent!=null`), "SFTP panel");
    const before = Buffer.from(peer.files.get("/upload.txt"));
    const changed = Buffer.from("ordinary changed fixture");
    fs.writeFileSync(localUpload, changed);
    const refused = await call("sftp.upload", "qa-direct-not-connected", "/");
    check("Disconnected SFTP transfer is refused", !!refused.error);
    let asked = 0;
    const initialDialog = dialog.showMessageBox;
    dialog.showMessageBox = async (w, o) => {
      asked++;
      return initialDialog(w, o);
    };
    await act('button[title="Upload file here"]');
    await until(() => asked > 0, "overwrite confirmation");
    await sleep(70);
    check(
      "UI upload to an existing file defaults to Cancel and preserves bytes",
      before.equals(peer.files.get("/upload.txt")),
    );
    dialog.showMessageBox = initialDialog;
    const activePane = await run(`document.querySelector('.tab.active').title`);
    assert(activePane);
    replaceConfirm = true;
    await act('button[title="Upload file here"]');
    await until(() => run(`!!document.querySelector('.sftp-error')`), "server cannot safely replace");
    replaceConfirm = false;
    check(
      "Server without atomic replacement keeps previous file and removes temporary upload",
      before.equals(peer.files.get("/upload.txt")) &&
        ![...peer.files.keys()].some((k) => k.endsWith(".part")),
    );
    peer.files.delete("/upload.txt");
    await act('button[title="Upload file here"]');
    await until(() => peer.files.get("/upload.txt")?.equals(changed), "UI upload via main picker");
    check(
      "UI selects and stages a new remote file byte-for-byte",
      peer.files.get("/upload.txt").equals(changed) &&
        ![...peer.files.keys()].some((k) => k.endsWith(".part")),
    );
    const pub = await call("profiles.list");
    const metadataOnly =
      !JSON.stringify(pub).includes(peer.password) && pub.sessions.every((s) => !("password" in s.cfg));
    const disk = fs.readFileSync(path.join(profile, "profiles-v1.json"), "utf8");
    check(
      "Windows OS encryption on disk; no generic vault or saved credentials in renderer",
      metadataOnly &&
        !disk.includes(peer.password) &&
        JSON.parse(disk).rows.some((r) => r.secrets.target.password?.v === 1) &&
        (await run(
          `!('vaultUnprotect' in window.portico)&&!('vaultProtect' in window.portico)&&localStorage.getItem('portico.sessions')===null`,
        )),
    );
    await act('#topbar-import');
    await until(() => run('!!document.querySelector(".import-modal")'), "import modal");
    destination = path.join(dir, "metadata-export.json");
    await btnText("Export sessions JSON…");
    await until(() => fs.existsSync(destination), "default export");
    const exp = JSON.parse(fs.readFileSync(destination));
    check(
      "Default JSON export omits password",
      exp.format === "portico-sessions-v1" &&
        exp.sessions.length >= 4 &&
        !JSON.stringify(exp).includes(peer.password) &&
        exp.sessions.every((s) => !("password" in s.cfg)),
    );
    assert(await run('!!document.querySelector("#export-metadata-note")'));
    await btnText("Cancel");
    await act('#topbar-import');
    await until(() => run('!!document.querySelector(".import-modal")'), "reopen");
    result.observations.export_option_visible = await run(`!!document.querySelector('.import-modal input[type="checkbox"]')`);
    result.observations.json_restore_present = await run(
      `[...document.querySelectorAll('.import-modal button')].some(b=>/import.*json|restore/i.test(b.textContent))`,
    );
    save();
    await btnText("Cancel");
    const layouts = [];
    for (const want of ["2h", "2v", "4", "1"]) {
      await act('button[title^="Cycle split"]');
      await until(() => run(`!!document.querySelector('.split-${want}')`), "split " + want);
      layouts.push(
        await run(`document.querySelector('.split-${want}').querySelectorAll('.terminal-wrap').length`),
      );
      await sleep(150);
    }
    check("Split toolbar cycles 2h/2v/4/1", JSON.stringify(layouts) === "[2,2,4,1]", { panes: layouts });
    await act('button[title="Start a new session"]');
    await until(() => run('!!document.querySelector(".form-grid")'), "new editor");
    await fill('.form-grid input[type="password"]', "ordinary sample");
    await run(
      `document.getElementById('protocol-telnet').click()`,
    );
    result.observations.ssh_to_telnet_carries_entered_text = await run(
      `document.querySelector('.form-grid input[type="password"]')?.value==='ordinary sample'`,
    );
    await btnText("Cancel");
    result.observations.menu_items = await run(`document.querySelectorAll('.menubar .menu-item').length`);
    save();
    let releaseJump;
    peer.gate.jump = (go) => {
      releaseJump = go;
    };
    const beforeCancel = peer.telemetry.shells.target;
    const pending = call("ssh.connect", "qa-cancel", jump);
    await until(() => typeof releaseJump === "function", "pending jump");
    await end("qa-cancel");
    await call("appInfo");
    releaseJump();
    const cancelOutcome = await pending;
    await sleep(250);
    peer.gate.jump = null;
    result.observations.close_during_jump = {
      connect_ok: cancelOutcome.ok,
      new_target_shells: peer.telemetry.shells.target - beforeCancel,
    };
    await end("qa-cancel");
    check(
      "Disconnect during jump yields failure and zero new target shells",
      !cancelOutcome.ok && result.observations.close_during_jump.new_target_shells === 0,
    );
    check(
      "No plaintext export control; own JSON import available",
      !result.observations.export_option_visible && result.observations.json_restore_present,
    );
    check(
      "Switching SSH to Telnet clears the secret; auto-login is opt-in",
      !result.observations.ssh_to_telnet_carries_entered_text,
    );
    destination = path.join(dir, "test-metadata-export.json");
    // The bridge must reject old secret flags, even if the test approves all dialogs.
    replaceConfirm = true;
    const denied = await call("profiles.export", true).then(() => false, () => true);
    replaceConfirm = false;
    check("Legacy secret flag cannot create a file through preload", denied && !fs.existsSync(destination));
    const exported = await call("profiles.export");
    const content = JSON.parse(fs.readFileSync(destination));
    check("Export writes metadata only to the selected file", exported.ok && exported.path === destination &&
      content.sessions.some(s => s.id === "direct") && !JSON.stringify(content).includes(peer.password));
    uploadFile = destination;
    const preview = await call("profiles.preview", "json");
    check(
      "Restore preview contains metadata, no saved secrets",
      preview.sessions.length === content.sessions.length && !JSON.stringify(preview).includes(peer.password),
    );
    await call("profiles.tree", "delete", ["session:direct"]);
    const restore = await call(
      "profiles.import",
      preview.token,
      preview.sessions.map((_, i) => i),
    );
    check(
      "Portico JSON restores a deleted profile without duplicating the others",
      restore.added === 1 && restore.sessions.length === content.sessions.length &&
        !restore.sessions.find(s=>s.name === "direct").cfg.hasPassword,
    );
    fs.rmSync(destination);
    // Only real terminal output, not command echo, may satisfy this check.
    await run(
      `window.qaPty='';window.portico.pty.onData((id,d)=>{if(id==='qa-pty')window.qaPty+=d;});void 0`,
    );
    await call("pty.start", "qa-pty", 80, 24);
    await call("pty.write", "qa-pty", "Write-Output ('PORTICO_'+(6*7))" + String.fromCharCode(13));
    await until(() => run(`window.qaPty.includes('PORTICO_42')`), "native Electron PTY");
    check("node-pty inside updated Electron returns computed command output", true);
    const exit = run(
      `new Promise(r=>{const off=window.portico.pty.onExit((id)=>{if(id==='qa-pty'){off();r(true);}});})`,
    );
    await call("pty.write", "qa-pty", "exit" + String.fromCharCode(13));
    await exit;
    // Restored JSON correctly has no secret. Seed a synthetic stored password again for the independent MFA test.
    const restoredDirect = restore.sessions.find(s=>s.name==='direct');
    await call('profiles.save',{...restoredDirect,cfg:{...restoredDirect.cfg,password:peer.password}});
    peer.gate.challenge = true;
    const mfa = call("ssh.connect", "qa-mfa", restoredDirect.id);
    await until(
      () => run(`!!document.querySelector('[aria-label="SSH authentication"]')`),
      "keyboard-interactive user prompt",
    );
    check(
      "OTP prompt does not autofill the saved password",
      await run(`document.querySelector('[aria-label="SSH authentication"] input').value===''`),
    );
    await fill('[aria-label="SSH authentication"] input', "qa-answer");
    await act('[aria-label="SSH authentication"] button[type="submit"]');
    check(
      "User-entered SSH challenge accepted by loopback server",
      (await mfa).ok && peer.telemetry.methods.includes("target:otp"),
    );
    await end("qa-mfa");
    peer.gate.challenge = false;
    // Telnet test uses its own prompt-only TCP peer, never a host from the user's sessions.
    const tcp = net.createServer(),
      accepted = [];
    tcp.on("connection", (socket) => {
      const item = { socket, bytes: Buffer.alloc(0) };
      accepted.push(item);
      socket.on("error", () => {});
      socket.on("data", (d) => {
        item.bytes = Buffer.concat([item.bytes, d]);
      });
    });
    await new Promise((r) => tcp.listen(0, "127.0.0.1", r));
    try {
      const login = {
        host: "127.0.0.1",
        port: tcp.address().port,
        username: "qa-local-user",
        auth: "password",
        password: "qa-telnet-value",
      };
      for (const autoLogin of [false, true]) {
        const id = "telnet-" + autoLogin;
        await call("profiles.save", { id, name: id, protocol: "telnet", cfg: { ...login, autoLogin } });
        assert((await call("telnet.connect", id, id)).ok);
        const t = accepted.at(-1);
        t.socket.write("lo");
        await sleep(20);
        t.socket.write("gin: ");
        await sleep(80);
        if (autoLogin) {
          await until(() => t.bytes.includes(Buffer.from(login.username)), "explicit username");
          t.socket.write("password: ");
          await until(() => t.bytes.includes(Buffer.from(login.password)), "explicit auto-login");
        }
        check(
          "Telnet " +
            (autoLogin
              ? "sends credentials only after explicit opt-in"
              : "does not send a username or password by default"),
          t.bytes.includes(Buffer.from(login.username)) === autoLogin &&
            t.bytes.includes(Buffer.from(login.password)) === autoLogin,
        );
        await call("telnet.disconnect", id);
      }
    } finally {
      for (const a of accepted) a.socket.destroy();
      tcp.close();
    }
    await act("#topbar-log");
    check(
      "Top-level Log button opens the log pane",
      await run(`!!document.querySelector('.log-pre')`),
    );
    result.observations.runtime = {
      electron: process.versions.electron,
      chromium: process.versions.chrome,
      node: process.versions.node,
    };
    result.completed = true;
    save();
    console.log("INTEGRATION_DONE", result.checks.length);
  } catch (e) {
    result.abort = e.message;
    console.error("INTEGRATION_ABORT", String(e.stack).split("\n").slice(0, 4).join("\n"));
    save();
  } finally {
    try {
      dbg?.detach();
    } catch {}
    for (const s of sockets) s.destroy();
    if (keyFile) fs.rmSync(keyFile, { force: true });
    peer?.close();
    clearTimeout(watchdog);
    setTimeout(() => app.exit(result.completed && result.checks.every((x) => x.pass) ? 0 : 2), 150);
  }
});
