// Isolated React-store + real broker tests; no OS credentials or network. OS encryption is covered by Electron tests.
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  Module = require("node:module"),
  { buildSync } = require("esbuild");
const root = path.resolve(__dirname, "../.."),
  scratch = process.env.TMPDIR || os.tmpdir();
fs.mkdirSync(scratch, { recursive: true });
const base = fs.mkdtempSync(path.join(scratch, "portico-state-"));
function compile(file) {
  const code = buildSync({
    entryPoints: [path.join(root, file)],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    external: ["electron"],
  }).outputFiles[0].text;
  return (overrides = {}) => {
    const m = new Module("portico-test", module);
    m.filename = __filename;
    m.paths = module.paths;
    const req = m.require.bind(m);
    m.require = (k) => (Object.hasOwn(overrides, k) ? overrides[k] : req(k));
    m._compile(code, __filename);
    return m.exports;
  };
}
const { Profiles } = compile("electron/profiles.ts")({ electron: {} }),
  store = compile("src/store.ts"),
  guard = compile("electron/security/ipcGuard.ts")({ electron: {} });
const noLegacy = { sessions: null, folders: null, macros: null };
const draft = (id, pw) => ({
  id,
  name: id,
  protocol: "ssh",
  cfg: {
    host: "127.0.0.1",
    port: 22,
    username: "fixture",
    auth: "password",
    ...(pw === undefined ? {} : { password: pw }),
  },
});
const cipher = () => {
  const boxes = new Map();
  let next = 0;
  return {
    async seal(s) {
      const data = "fixture-box-" + ++next;
      boxes.set(data, s);
      return { v: 1, data };
    },
    async open(b) {
      if (!boxes.has(b.data)) throw Error("Cannot unlock fixture credential");
      return boxes.get(b.data);
    },
  };
};
const file = () => path.join(fs.mkdtempSync(path.join(base, "case-")), "profiles.json");
const pause = () => new Promise((r) => setTimeout(r, 2));
async function until(f) {
  for (let i = 0; i < 300; i++) {
    if (f()) return;
    await pause();
  }
  throw Error("Timed out");
}
function boot(db, values = new Map(), gate = Promise.resolve()) {
  global.localStorage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
  const events = [];
  global.window = {
    confirm: () => true,
    portico: {
      profiles: {
        init: (l) =>
          db.run(async () => {
            await gate;
            return db.init(l);
          }),
        save: (v) => db.run(() => db.save(v)),
        tree: (...a) => db.run(() => db.tree(...a)),
        saveMacro: (...a) => db.run(() => db.saveMacro(...a)),
        deleteMacro: (id) => db.run(() => db.removeMacro(id)),
      },
      pty: { write: (...a) => events.push(a) },
      ssh: { write: (...a) => events.push(a) },
      telnet: { write: (...a) => events.push(a) },
    },
  };
  return { st: store().useStore, values, events };
}
test('RDP remember rejects a changed bookmark or a smart-card PIN, without committing a secret', async () => {
  const f=file(),db=new Profiles(f,cipher());await db.init(noLegacy);
  const rdp={id:'rdp-test',name:'RDP',protocol:'rdp',cfg:{host:'127.0.0.1',port:3389,username:'fixture',auth:'password'}};
  await db.save(rdp);const stamp=db.rdpLoginStamp(rdp.id);assert.match(stamp,/^[0-9a-f]{64}$/);
  await db.save({...rdp,cfg:{...rdp.cfg,port:3390}});
  const b=Buffer.from('fixture-unused');try {
    await assert.rejects(db.rememberRdpLogin(rdp.id,stamp,b,'Untouched',()=>true));
    assert.equal(db.snapshot().sessions[0].cfg.hasPassword,false);assert.equal(db.accountList().length,0);
    await db.save({...rdp,cfg:{...rdp.cfg,rdpCardLogin:true}});assert.equal(db.rdpLoginStamp(rdp.id),undefined);
    await assert.rejects(db.rememberRdpLogin(rdp.id,stamp,b,'Untouched',()=>true));
    assert.equal(db.snapshot().sessions[0].cfg.hasPassword,false);assert.equal(db.accountList().length,0);
  } finally {b.fill(0)}
});
test('RDP remember canceled while sealing changes neither session nor account book', async () => {
  const f=file(),enc=cipher(),db=new Profiles(f,enc);await db.init(noLegacy);
  const id='rdp-cancel';await db.save({id,name:'Cancel',protocol:'rdp',cfg:{host:'127.0.0.1',port:3389,username:'fixture',auth:'password'}});
  const before=fs.readFileSync(f),original=enc.seal.bind(enc);let notify,release,live=true;
  const entered=new Promise(r=>notify=r),gate=new Promise(r=>release=r);
  enc.seal=async(value)=>{notify();await gate;return original(value)};
  const b=Buffer.from('fixture-unused');try {
    const job=db.run(()=>db.rememberRdpLogin(id,db.rdpLoginStamp(id),b,'Canceled',()=>live));
    await entered;live=false;release();await assert.rejects(job);
    assert.deepEqual(fs.readFileSync(f),before);assert.equal(db.snapshot().sessions[0].cfg.hasPassword,false);assert.equal(db.accountList().length,0);
  } finally {b.fill(0);release()}
});
test("early Save is queued after migration: old and new survive actual file reopen", async () => {
  const f = file(),
    enc = cipher(),
    v = new Map([["portico.sessions", JSON.stringify([draft("old", "ordinary")])]]);
  let release;
  const x = boot(new Profiles(f, enc), v, new Promise((r) => (release = r)));
  const save = x.st.getState().saveSession(draft("added", "invented"));
  assert.equal(fs.existsSync(f), false);
  release();
  assert.equal((await save).id, "added");
  assert.deepEqual(
    x.st.getState().sessions.map((s) => s.id),
    ["old", "added"],
  );
  assert(!v.has("portico.sessions"));
  const db = new Profiles(f, enc);
  const restored = await db.init(noLegacy);
  assert.deepEqual(
    restored.sessions.map((s) => s.id),
    ["old", "added"],
  );
  await db.tree("delete", ["session:old"]);
  assert.deepEqual(
    (await new Profiles(f, enc).init(noLegacy)).sessions.map((s) => s.id),
    ["added"],
  );
});
test("metadata export and snapshot never open the vault or expose unrecognized stored fields", async () => {
  const f = file(), enc = cipher(), db = new Profiles(f, enc);
  await db.init(noLegacy);
  const profile = draft("sample", "target-fixture");
  profile.cfg.passphrase = "key-fixture";
  profile.cfg.jump = { ...draft("jump", "jump-fixture").cfg, passphrase: "jump-key-fixture" };
  await db.save(profile);
  await db.newAccount("QA account", "fixture", "account-fixture");
  await db.setSudoCredential("sample", "sudo-fixture");
  await db.saveMacro("QA macro", "macro-fixture");
  const stored = JSON.parse(fs.readFileSync(f));
  Object.assign(stored.rows[0].meta, { unexpected: "unrecognized-fixture" });
  Object.assign(stored.rows[0].meta.cfg, { password: "plaintext-fixture", extra: "unrecognized-fixture" });
  stored.rows[0].meta.cfg.jump.passphrase = "nested-fixture";
  fs.writeFileSync(f, JSON.stringify(stored));
  const prior = fs.readFileSync(f);
  let opens = 0;
  const reopened = new Profiles(f, { ...enc, open() { opens++; throw Error("OS vault unavailable"); } });
  const view = await reopened.init(noLegacy);
  assert.deepEqual(fs.readFileSync(f), prior); // just viewing never rewrites the user's store
  assert.equal(view.sessions[0].cfg.hasPassword, true);
  assert.equal(view.sessions[0].cfg.jump.hasPassphrase, true);
  const forbidden = /target-fixture|key-fixture|jump-fixture|account-fixture|sudo-fixture|macro-fixture|plaintext-fixture|nested-fixture|unrecognized-fixture|fixture-box-/;
  assert.doesNotMatch(JSON.stringify(view), forbidden);
  const clean = await reopened.exportData();
  assert.doesNotMatch(JSON.stringify(clean), forbidden);
  assert.deepEqual(Object.keys(clean).sort(), ["folders", "format", "sessions"]);
  assert.deepEqual(clean.sessions, [{ id: "sample", name: "sample", protocol: "ssh", cfg: {
    host: "127.0.0.1", port: 22, username: "fixture", auth: "password", jump: {
      host: "127.0.0.1", port: 22, username: "fixture", auth: "password" } } }]);
  assert.deepEqual(await reopened.exportData(true), clean); // untyped caller cannot activate a secret mode
  assert.equal(opens, 0);
  const restore = new Profiles(file(), cipher()); await restore.init(noLegacy);
  const restored = await restore.importRows(clean.sessions, clean.folders);
  assert.equal(restored.sessions[0].cfg.hasPassword, false);
  assert.equal(restored.sessions[0].cfg.jump.hasPassphrase, false);
  const usable = new Profiles(f, enc); await usable.init(noLegacy);
  assert.equal((await usable.forConnection("sample", "ssh")).password, "target-fixture");
});
test("failed save leaves editor open and does not change disk or start a connection", async () => {
  const f = file(),
    enc = cipher(),
    db = new Profiles(f, enc),
    x = boot(db);
  await until(() => x.st.getState().profileReady);
  const before = fs.readFileSync(f);
  x.st.getState().openEditor();
  enc.seal = async () => {
    throw Error("OS store locked");
  };
  const o = await x.st.getState().saveSession(draft("new", "sample"));
  assert.equal(o, null);
  assert(x.st.getState().editorOpen);
  assert(x.st.getState().profileError);
  assert(fs.readFileSync(f).equals(before));
  assert.equal(x.st.getState().sessions.length, 0);
  assert.equal(x.st.getState().tabs.length, 1);
});
test("migration failure preserves original ciphertext; conflicting or partial legacy storage cannot erase profiles", async () => {
  const f = file(),
    enc = cipher(),
    db = new Profiles(f, enc),
    v = new Map([["portico.sessions", JSON.stringify([draft("one", "enc2:bad")])]]);
  const x = boot(db, v);
  await until(() => x.st.getState().vaultLocked);
  assert(v.has("portico.sessions"));
  assert(!fs.existsSync(f));
  const other = file(),
    old = { ...noLegacy, sessions: JSON.stringify([draft("old")]), folders: '["Work"]' };
  await new Profiles(other, enc).init(old);
  const r = await new Profiles(other, enc).init({ ...old, sessions: null });
  assert.deepEqual(
    r.sessions.map((s) => s.id),
    ["old"],
  );
  await assert.rejects(new Profiles(other, enc).init({ ...old, folders: '["Changed"]' }));
});
test("typed enc2: text is a password, all four fields remain private; destination changes cannot inherit old secrets", async () => {
  const enc = cipher(),
    db = new Profiles(file(), enc);
  await db.init(noLegacy);
  const d = draft("s", "enc2:literal");
  d.cfg.passphrase = "a";
  d.cfg.jump = { ...draft("j", "b").cfg, passphrase: "c" };
  const v = await db.save(d);
  assert(!("password" in v.sessions[0].cfg));
  assert(!("passphrase" in v.sessions[0].cfg.jump));
  assert.equal((await db.forConnection("s", "ssh")).password, "enc2:literal");
  const copied = db.tree("duplicate", ["session:s"]);
  const copy = copied.sessions.find((s) => s.id !== "s");
  assert.equal((await db.forConnection(copy.id, "ssh")).jump.password, "b");
  const meta = v.sessions[0];
  meta.name = "renamed";
  await db.save(meta);
  assert.equal((await db.forConnection("s", "ssh")).password, "enc2:literal");
  meta.cfg.host = "localhost";
  await db.save(meta);
  assert.equal((await db.forConnection("s", "ssh")).password, undefined);
  assert.equal((await db.forConnection("s", "ssh")).jump.password, undefined);
  await assert.rejects(db.forConnection("s", "telnet"));
});
test("broadcast uses only confirmed panes and recording can be discarded without plaintext persistence", async () => {
  const f = file(),
    enc = cipher(),
    db = new Profiles(f, enc),
    x = boot(db);
  await until(() => x.st.getState().profileReady);
  const s = x.st.getState(),
    a = s.openTab("local", "A"),
    b = s.openTab("local", "B");
  s.setSplit(b, "2h");
  s.toggleMultiExec();
  s.sendInput(b, "sample");
  assert.equal(x.events.length, 2);
  assert(!x.events.some(([pane]) => pane === a));
  s.setActive(a);
  assert(!x.st.getState().multiExec);
  s.startRecording();
  s.sendInput(a, "discard sample");
  s.cancelRecording();
  assert.equal(x.st.getState().recData, "");
  s.startRecording();
  s.sendInput(a, "macro text");
  s.stopRecording("fixture");
  await until(() => x.st.getState().macros.length === 1);
  assert(!x.values.has("portico.macros"));
  assert(!fs.readFileSync(f, "utf8").includes("macro text"));
  assert.equal(x.st.getState().macros[0].data, undefined);
  assert.equal(await db.forPlayback(x.st.getState().macros[0].id), "macro text");
});
test("IPC allows the exact top document only and rejects missing senderFrame", () => {
  const url = "file:///C:/unit/dist/index.html",
    frame = { url },
    wc = { isDestroyed: () => false, mainFrame: frame };
  guard.setTrustedWebContents(wc, url);
  assert(guard.isTrustedSender({ sender: wc, senderFrame: frame }));
  for (const event of [
    { sender: wc, senderFrame: null },
    { sender: wc, senderFrame: { url } },
    { sender: {}, senderFrame: frame },
  ])
    assert(!guard.isTrustedSender(event));
  for (const other of ["file:///C:/other/index.html", url + "?qa", url + "#page", "http://127.0.0.1:5199/"]) {
    frame.url = other;
    assert(!guard.isTrustedSender({ sender: wc, senderFrame: frame }));
  }
  guard.setTrustedWebContents(null);
});
test("distribution contains no QA bootstrap or general vault operations", () => {
  const files = [
    path.join(root, "dist-electron/main.js"),
    path.join(root, "dist-electron/preload.js"),
    ...fs
      .readdirSync(path.join(root, "dist/assets"))
      .filter((s) => s.endsWith(".js"))
      .map((s) => path.join(root, "dist/assets", s)),
  ];
  const text = files.map((f) => fs.readFileSync(f, "utf8")).join("");
  for (const x of [
    "PORTICO_AUTO_QUERY",
    "PORTICO_TRUST_HOSTKEY",
    "PORTICO_SSH_TEST",
    "VITE_DEV_SERVER_URL",
    "vault:unprotect",
    "vaultUnprotect",
    "vault:protect",
    "MACRO_TEST_PASS",
    "PORTICO_USER_DATA",
  ])
    assert(!text.includes(x), x);
});
