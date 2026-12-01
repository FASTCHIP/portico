// Real stdio MCP SDK, real production window/IPC, disposable Windows vault and loopback only.
const { app, BrowserWindow, dialog } = require("electron"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto"),
  cp = require("node:child_process"),
  readline = require("node:readline"),
  { once } = require("node:events"),
  assert = require("node:assert/strict");
const { picture, badPair, rotate } = require("./qa-helpers.cjs");
const { base, profile, output } = require("../security-qa/env.cjs"),
  guestDir = process.argv.includes('--qa-disposable-guest') && path.resolve(process.argv[process.argv.indexOf('--qa-disposable-guest')+1]),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  q = JSON.stringify;
if (guestDir) {
  const root = fs.realpathSync.native(process.env.PORTICO_QA_PARENT);
  assert.equal(path.dirname(guestDir), root);
  assert(/^portico-agent-[a-z0-9_]+$/.test(path.basename(guestDir)));
  assert(fs.existsSync(path.join(guestDir, "qa-overlay.qcow2")));
}
const report = { scope: guestDir ? "disposable-debian" : "loopback-ssh2", checks: [], passed: false },
  file = path.join(output, guestDir ? "agent-linux.json" : "agent-loopback.json");
let f,
  win,
  w,
  allowed = false,
  share = true,
  delayApproval,
  entered,
  approvals = 0,
  badDialog = false,
  untrusted = false,
  sdk;
const children = new Set(),
  transcript = [];
function ck(name, x) {
  if (!x) throw Error(name);
  report.checks.push(name);
  console.log("PASS", name);
}
async function until(fn, n = 9000) {
  let v;
  for (const end = Date.now() + n; Date.now() < end;) {
    try {
      if ((v = await fn())) return v;
    } catch {}
    await sleep(45);
  }
  throw Error("QA wait exceeded");
}
dialog.showMessageBox = async (_w, o) => {
  const ok = o.title === "Portico Agent access" && o.defaultId === 0 && o.cancelId === 0;
  badDialog ||= !ok;
  if (!ok) return { response: 0 };
  if (o.message === "Share one saved SSH session?") return { response: share ? 1 : 0 };
  if(o.message==='Run this exact task once?'){assert.equal(o.defaultId,0);assert(o.detail.includes(JSON.stringify(['/usr/bin/id','-u']))&&o.detail.includes(JSON.stringify(['/usr/sbin/sshd','-t'])));approvals++;return {response:allowed?1:0};}
  assert.equal(o.message, "Allow this sudo diagnostic once?");
  approvals++;
  if (delayApproval) {
    entered = true;
    await delayApproval;
  }
  return { response: allowed ? 1 : 0 };
};
dialog.showMessageBoxSync = () => {
  untrusted = true;
  return 1;
};
require("../../dist-electron/main.js");
const qaExportFile=path.join(base,'temporary-human-export.json');
dialog.showSaveDialog=async()=>({canceled:false,filePath:qaExportFile});
function start(inv) {
  const root = path.resolve(__dirname, "../.."),
    py = process.env.PORTICO_QA_PYTHON || "python";
  const c = cp.spawn(
    py,
    ["-u", path.join(__dirname, "sdk_client.py"), path.join(root, "dist-electron/mcp.cjs"), inv],
    {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        Path: process.env.Path,
        SystemRoot: process.env.SystemRoot,
        USERPROFILE: process.env.USERPROFILE,
        HOME: process.env.HOME,
        APPDATA: process.env.APPDATA,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        TEMP: base,
        TMP: base,
        PYTHONUTF8: "1",
      },
    },
  );
  children.add(c);
  c.stderr.on("data", (d) => transcript.push(d.toString()));
  c.once("exit", () => children.delete(c));
  const rl = readline.createInterface({ input: c.stdout }),
    iter = rl[Symbol.asyncIterator]();
  const get = async () => {
    const r = await iter.next();
    if (r.done) throw Error("SDK closed early");
    transcript.push(r.value);
    return JSON.parse(r.value);
  };
  const ready = get();
  return {
    ready,
    call: async (name, args = {}) => {
      let line = JSON.stringify({ name, args });
      transcript.push(line);
      c.stdin.write(line + "\n");
      return get();
    },
    close: async () => {
      const x = once(c, "exit");
      c.stdin.end();
      await x;
    },
  };
}
const act = (s) => w.executeJavaScript(s, true);
const api = (m, ...v) => act(`window.portico.${m}(${v.map(q).join(",")})`);
const admin = () => api("agentAdmin.state");
const click = (s) => act(`document.querySelector(${q(s)}).click()`);
let saved, label;
async function grant(mode, pem = "") {
  if ((await admin()).active) await api("agentAdmin.revoke");
  return (await api("agentAdmin.share", saved, mode, pem, 5)).invitation;
}
async function attach(inv) {
  const s = start(inv);
  const tools = (await s.ready).tools;
  assert.deepEqual(tools, ["sessions_list", "connection_open", "connection_close", "action_run", "task_run"]);
  const ls = await s.call("sessions_list");
  if (ls.error) throw Error("pairing: " + ls.value.error);
  return { s, alias: ls.value.sessions[0].id, ls };
}
async function connected(mode, pem = "") {
  const inv = await grant(mode, pem),
    { s, alias } = await attach(inv);
  const op = await s.call("connection_open", { sessionId: alias });
  if (op.error) throw Error("connect: " + op.value.error);
  return [s, op.value.connectionId];
}
const action = (s, id, a) => s.call("action_run", { connectionId: id, action: a });
const denied = (v) => v.error || v.failed;
const watchdog = setTimeout(() => finish(new Error("watchdog")), 150000);
let finishing = false;
async function finish(e) {
  if (finishing) return;
  finishing = true;
  clearTimeout(watchdog);
  try {
    if (w && !w.isDestroyed()) await api("agentAdmin.revoke");
  } catch {}
  for (const c of children) c.kill();
  f?.close?.();
  if (e) {
    report.failure = String(e.message || e)
      .replace(/[\r\n].*/s, "")
      .slice(0, 180);
    console.error("AGENT_QA_FAIL", report.failure);
  } else report.passed = true;
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  app.exit(e ? 1 : 0);
}
app.whenReady().then(async () => {
  try {
    assert.equal(path.resolve(app.getPath("userData")), profile);
    win = BrowserWindow.getAllWindows()[0];
    w = win.webContents;
    f = guestDir
      ? JSON.parse(fs.readFileSync(path.join(guestDir, "fixture-private.json"), "utf8"))
      : await require("./peer.cjs").fixture();
    assert.equal(f.host, "127.0.0.1");
    assert(Number.isInteger(f.port) && f.port > 1024);
    const cert = guestDir && !process.env.PORTICO_QA_TASK_ONLY ? fs.readFileSync(path.join(guestDir, "helper.crt"), "utf8") : "";
    saved = "private-" + crypto.randomUUID();
    label = f.user + "@" + f.host;
    const draft = {
      id: saved,
      name: label,
      protocol: "ssh",
      cfg: { host: f.host, port: f.port, username: f.user, password: f.password, auth: "password" },
    };
    await until(() => act('!!document.querySelector(".connections-tree")'));
    if (!guestDir) {await click('#agent-access');await until(()=>act('!!document.querySelector("#agent-profile")'));await picture(w,output);await click('.agent-panel header button');}
    await api("profiles.save", draft);
    await api("profiles.save", { ...draft, id: "unguarded-other", name: "never share" });
    w.reload();
    await until(() => act('!!document.querySelector("#agent-access")'));
    ck(
      "Disabled on startup; public profile snapshot excludes the password",
      !(await admin()).active && !JSON.stringify(await api("profiles.list")).includes(f.password),
    );
    await click("#agent-access");

    await until(() =>
      act(`Array.from(document.querySelector('#agent-profile')?.options??[]).some(e=>e.value===${q(saved)})`),
    );
    await act(
      `document.querySelector('#agent-profile').value=${q(saved)};document.querySelector('#agent-profile').dispatchEvent(new Event('change',{bubbles:true}));void 0`,
    );
    share = false;
    await click("#agent-share");
    await until(() => act(`/denied|отклон|отказ|запрещ|недоступ/i.test(document.querySelector('.agent-panel [role=status]')?.textContent ?? '')`));
    ck("Human denial of initial sharing creates no grant", !(await admin()).active);
    share = true;
    await click("#agent-share");
    await until(async () => (await admin()).active);
    let inv = (await admin()).invitation;
    ck("Share button creates one local invitation", fs.existsSync(inv));
    ck("Incorrect local authentication proof rejected before pairing", await badPair(inv));
    let { s, alias, ls } = await attach(inv);
    sdk = s;
    ck("Independent SDK initializes and discovers five real MCP tools", true);
    ck(
      "One random alias; no unshared profile; sudo is disabled by default",
      ls.value.sessions.length === 1 &&
        alias !== saved &&
        !JSON.stringify(ls).includes("sudo.") &&
        ls.value.sessions[0].name === "Shared SSH session",
    );
    ck("Invitation is consumed", !fs.existsSync(inv));
    const second = start(inv);
    await second.ready;
    ck("Second client cannot use the consumed invitation", denied(await second.call("sessions_list")));
    await second.close();
    ck("Another ID is denied", denied(await s.call("connection_open", { sessionId: crypto.randomUUID() })));
    ck(
      "Endpoint overrides and arbitrary executables are rejected",
      denied(await s.call("connection_open", { sessionId: alias, host: "other.invalid" })) &&
        denied(await s.call("action_run", { connectionId: alias, action: "arbitrary" })),
    );
    let v = await s.call("connection_open", { sessionId: alias });
    ck(
      "Unpinned host denied without approval or authentication",
      v.value?.error === "host_key_not_trusted" && !untrusted && (!f.counts || f.counts.auth === 0),
    );
    fs.writeFileSync(path.join(profile, "known_hosts.json"), q({ [f.host + ":" + f.port]: crypto.randomBytes(32).toString('base64') }));
    ck('Changed SSH host key also refuses authentication', (await s.call('connection_open',{sessionId:alias})).value?.error==='host_key_not_trusted'&&!untrusted&&(!f.counts||f.counts.auth===0));
    fs.writeFileSync(path.join(profile, "known_hosts.json"), q({ [f.host + ":" + f.port]: f.key }));
    v = await s.call("connection_open", { sessionId: alias });
    ck("SSH authenticates from the OS-encrypted saved password", !v.error && !!v.value.connectionId);
    let id = v.value.connectionId;
    v = await action(s, id, "system.kernel");
    ck("Linux kernel diagnostic returns only a typed result", v.value?.result?.kernel === "Linux");
    v = await action(s, id, "system.uptime");
    ck("Uptime is returned as a number", Number.isInteger(v.value?.result?.uptimeSeconds));
    v = await action(s, id, "system.disk");
    ck("Root filesystem usage is a percentage", Number.isInteger(v.value?.result?.rootFilesystemUsedPercent));
    ck(
      "No sudo action or prompt under the non-elevated grant",
      denied(await action(s, id, "sudo.uid")) && approvals === 0,
    );
    if (f.dirty) {
      f.dirty(true);
      ck("Secret-bearing remote stdout is never relayed", denied(await action(s, id, "system.kernel")));
      f.dirty(false);
    }
    ck(
      "Close ends the owned handle",
      !(await s.call("connection_close", { connectionId: id })).error &&
        denied(await action(s, id, "system.kernel")),
    );
    await s.close();
    await until(async () => !(await admin()).active);
    if(guestDir && process.env.PORTICO_QA_TASK_ONLY){[s,id]=await connected('task-login');const cmd={connectionId:id,commands:[['/usr/bin/id','-u'],['/usr/sbin/sshd','-t']]};allowed=false;ck('One native Deny refuses whole task',(await s.call('task_run',cmd)).value?.error==='approval_denied');allowed=true;const before=approvals;const task=await s.call('task_run',cmd);ck('One native approval, two real sudo commands, no helper',task.value?.completed===true&&approvals===before+1);ck('Task MCP transcript excludes SSH identity and secret',![f.user,f.password,saved,label].some(x=>transcript.join('').includes(x)));await s.close();return await finish();}
    [s, id] = await connected("noninteractive");
    allowed = false;
    ck(
      "Denied sudo approval does not run the action",
      (await action(s, id, "sudo.uid")).value?.error === "approval_denied",
    );
    allowed = true;
    v = await action(s, id, "sudo.uid");
    ck(
      guestDir
        ? "Password-required policy refuses noninteractive elevation"
        : "Preauthorized fixed sudo action executes",
      guestDir ? denied(v) : v.value?.result?.elevated === true,
    );
    await s.close();
    await until(async () => !(await admin()).active);
    if (guestDir) {
      [s, id] = await connected("login", cert);
      v = await action(s, id, "sudo.uid");
      ck("Real sudo/PAM: saved SSH password, effective UID zero", v.value?.result?.elevated === true);
      v = await action(s, id, "sudo.sshd_config_check");
      ck("Real privileged OpenSSH configuration validation", v.value?.result?.configurationValid === true);
      await s.close();
      await until(async () => !(await admin()).active);
      const wrong = "invalid-" + crypto.randomUUID();
      await api("agentAdmin.separate", saved, wrong);
      [s, id] = await connected("separate", cert);
      ck(
        "Wrong separate password denied without falling back to SSH password",
        denied(await action(s, id, "sudo.uid")),
      );
      await s.close();
      await until(async () => !(await admin()).active);
      const separate = "alternate-" + crypto.randomUUID();
      await api("agentAdmin.separate", saved, separate);
      [s, id] = await connected("separate", cert);
      try {
        await rotate(guestDir, f, separate);
        ck(
          "Different saved sudo credential works after SSH login",
          (await action(s, id, "sudo.uid")).value?.result?.elevated === true,
        );
      } finally {
        await rotate(guestDir, f, f.password);
      }
      ck(
        "Distinct sudo password absent from disk plaintext and MCP messages",
        !fs.readFileSync(path.join(profile, "profiles-v1.json"), "utf8").includes(separate) &&
          !transcript.join("").includes(separate),
      );
      const ex = await api('profiles.export');
      try {
        const exported = fs.readFileSync(qaExportFile,'utf8'), publicView = JSON.stringify(await api('profiles.list'));
        ck('SSH and separate sudo credentials absent from export and public snapshot', ex.ok &&
          [exported,publicView].every(s=>!s.includes(f.password) && !s.includes(separate)));
      } finally { fs.rmSync(qaExportFile,{force:true}); }
      await s.close();
      await until(async () => !(await admin()).active);
    }
    [s, id] = await connected("noninteractive");
    let resume;
    delayApproval = new Promise((r) => {
      resume = r;
    });
    entered = false;
    const pending = action(s, id, "sudo.uid");
    await until(() => entered);
    await api("agentAdmin.revoke");
    resume();
    delayApproval = undefined;
    ck(
      "Revocation while awaiting native approval invalidates outstanding call",
      denied(await pending) && !(await admin()).active,
    );
    await s.close();
    [s, id] = await connected("off");
    await api("profiles.save", { ...draft, name: "changed" });
    ck(
      "Editing the profile invalidates the active client",
      denied(await action(s, id, "system.kernel")) && !(await admin()).active,
    );
    await s.close();
    [s, id] = await connected("off");
    const now = Date.now;
    Date.now = () => now() + 360000;
    try {
      ck(
        "Expired grant rejects actions and closes connection",
        denied(await action(s, id, "system.kernel")) && !(await admin()).active,
      );
    } finally {
      Date.now = now;
    }
    await s.close();
    if (f.counts)
      ck(
        "No interactive shell, PTY, or secret sent as exec stdin",
        f.counts.pty === 0 && f.counts.shell === 0 && f.counts.stdin === 0,
      );
    ck("Confirmation defaults to Deny", !badDialog);
    if (guestDir && process.env.PORTICO_QA_HERMES === '1') {
      const invitation=await grant('login',cert),py=process.env.PORTICO_QA_PYTHON||'python';
      const msg=await new Promise((res,rej)=>{const c=cp.execFile(py,[path.join(__dirname,'hermes_client.py'),path.resolve(__dirname,'../../dist-electron/mcp.cjs'),invitation,base],{cwd:base,windowsHide:true,timeout:70000,env:{Path:process.env.Path,PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:process.env.APPDATA,TEMP:base,TMP:base,PYTHONUTF8:'1'}},(e,stdout,stderr)=>{children.delete(c);transcript.push(stdout,stderr);if(e){const last=stderr.split(/\r?\n/).filter(Boolean).at(-1)||'no detail';console.error('Hermes native QA:', last.replaceAll(f.user,'<redacted>').replaceAll(f.password,'<redacted>').slice(0,180));rej(Error('Hermes registry failed'));}else res(stdout);});children.add(c);});
      ck('Native Hermes registry calls session list/open, Linux diagnostic, approved real sudo and close',String(msg).includes('HERMES_NATIVE_PASS'));
    }
    const raw = transcript.join("\n");
    ck(
      "No saved username, password, label, profile ID or endpoint in SDK transcript",
      ![f.user, f.password, saved, label, f.host].some((x) => raw.includes(x)),
    );
    await finish();
  } catch (e) {
    await finish(e);
  }
});
