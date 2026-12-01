"use strict";
// Integration with the actual renderer/main and a real LOCAL read-only collector. The RDP child is inert.
// No external network: the synthetic session is never launched and the only permitted PowerShell target is localhost.
const { app, BrowserWindow, dialog } = require("electron");
const { profile, output } = require("./env.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  cp = require("node:child_process"),
  { promisify } = require("node:util"),
  { EventEmitter } = require("node:events"),
  { Writable, PassThrough } = require("node:stream");
const main = path.resolve(
    process.env.PORTICO_QA_APP_MAIN ||
      path.join(__dirname, "../../dist-electron/main.js"),
  ),
  base = path.resolve(path.dirname(main), ".."),
  exe = path.join(base, "native/rdp/win32-x64/portico-rdp.exe"),
  script = path.join(base, "native/rdp/host-metrics.ps1");
const originalSpawn = cp.spawn,
  originalExec = cp.execFile,
  localExec = promisify(originalExec);
const server = "fixture-counters.invalid";
const packet = (t, b) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(t);
  h.writeUInt32LE(b.length, 4);
  return Buffer.concat([h, b]);
};
let children = 0,
  reads = 0,
  asks = 0,
  localSamples = 0,
  denyNext = false,
  gate,
  started,
  returned,
  allow = false,
  actual;
cp.spawn = function (file, args, opts) {
  assert.equal(path.normalize(file), exe);
  assert.deepEqual(args, []);
  assert.equal(opts.stdio[1], "pipe");
  children++;
  let init = false;
  const c = new EventEmitter();
  c.stdout = new PassThrough();
  c.stdin = new Writable({
    write(chunk, enc, cb) {
      if (!init) {
        init = true;
        setImmediate(() => {
          if (!c.killed) c.stdout.write(packet(1, Buffer.alloc(0)));
        });
      }
      cb();
    },
  });
  c.killed = false;
  c.kill = () => {
    if (!c.killed) {
      c.killed = true;
      c.stdout.end();
      c.emit("close", 0);
    }
    return true;
  };
  return c;
};
const deny = () => {
  throw Error("unexpected collector callback path");
};
deny[promisify.custom] = async (file, args, opts) => {
  assert.equal(
    path.normalize(file),
    path.join(
      process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
  );
  assert.deepEqual(args, ["-NoProfile", "-NonInteractive", "-File", script]);
  assert.equal(opts.env.PORTICO_METRICS_HOST, server);
  reads++;
  if (denyNext) {
    denyNext = false;
    throw Object.assign(Error("simulated access refusal"), { code: 21 });
  }
  if (started) started();
  if (gate) await gate;
  const result = await localExec(file, args, {
    ...opts,
    env: { ...opts.env, PORTICO_METRICS_HOST: "localhost" },
  });
  actual = JSON.parse(result.stdout);
  assert(actual.host && Number.isFinite(actual.cpu) && actual.ramTotal > 0);
  assert(Array.isArray(actual.volumes));
  localSamples++;
  if (returned) returned();
  return result;
};
cp.execFile = deny;
assert.equal(path.resolve(app.getPath("userData")), path.resolve(profile));
assert.equal(path.resolve(app.getPath("sessionData")), path.resolve(profile));
require(main);
const q = JSON.stringify,
  delay = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => app.exit(3), 46000);
app.whenReady().then(async () => {
  try {
    const w = BrowserWindow.getAllWindows()[0],
      wc = w.webContents,
      j = (s) => wc.executeJavaScript(s);
    const wait = async (f, label) => {
      for (let i = 0; i < 300; i++) {
        if (await f().catch(() => false)) return;
        await delay(40);
      }
      throw Error("metrics UI: " + label);
    };
    await wait(() => j(`!!document.querySelector('#account-book')`), "home");
    const sess = {
      id: "counter-fixture",
      name: "QA counters",
      protocol: "rdp",
      cfg: {
        host: server,
        port: 3390,
        auth: "password",
        username: "fixture",
        password: "synthetic-qa-only",
      },
    };
    await j(`window.portico.profiles.save(${q(sess)})`);
    delete sess.cfg.password;
    await new Promise((r) => {
      wc.once("did-finish-load", r);
      wc.reload();
    });
    await wait(() => j(`!!document.querySelector('.home-session')`), "profile");
    dialog.showMessageBox = async (_w, o) => {
      assert.equal(o.defaultId, 0);
      assert.equal(o.cancelId, 0);
      assert(
        o.detail.includes(server) &&
          o.detail.includes("Пароль из RDP не передаётся"),
      );
      assert(!o.detail.includes("synthetic-qa"));
      asks++;
      return { response: allow ? 1 : 0 };
    };
    await j(`document.querySelector('.home-session').click()`);
    await wait(
      () => j(`document.querySelector('.rdp-view')?.dataset.live==='true'`),
      "inert session",
    );
    assert.equal(children, 1);
    const show = () =>
        j(`document.querySelector('[data-rdp-diagnostics]').click()`),
      close = () => j(`document.querySelector('.rdp-dismiss').click()`),
      get = () => j(`document.querySelector('[data-rdp-refresh]').click()`);
    await show();
    await wait(() => j(`!!document.querySelector('.rdp-inspector')`), "panel");
    assert.equal(reads, 0);
    assert.equal(asks, 0);
    await get();
    await wait(
      () => j(`!!document.querySelector('[data-reason=declined]')`),
      "decline",
    );
    assert.equal(reads, 0);
    assert.equal(asks, 1);
    allow = true;
    await get();
    await wait(
      () => j(`!!document.querySelector('.rdp-sample')`),
      "live localhost sample",
    );
    assert.equal(reads, 1);
    assert.equal(asks, 2);
    assert(
      await j(
        `(()=>{const x=document.querySelector('.rdp-sample'),cpu=[...x.querySelectorAll('dt')].find(d=>d.textContent==='Процессор')?.nextElementSibling?.textContent;return x.textContent.includes(${q(actual.host)})&&!!cpu?.endsWith('%')&&x.textContent.includes('ГиБ')&&x.querySelectorAll('h4').length>=${actual.volumes.length}})()`,
      ),
      "real CPU/RAM/volumes rendered",
    );
    const id = await j(
      `document.querySelector('.rdp-inspector').id.slice('rdp-inspector-'.length)`,
    );
    await wait(
      () => j(`!document.querySelector('[data-rdp-refresh]').disabled`),
      "first cooldown clears",
    );
    denyNext = true;
    await get();
    await wait(
      () => j(`!!document.querySelector('[data-reason=access]')`),
      "specific Windows denial",
    );
    const res = await j(`window.portico.rdp.hostMetrics(${q(id)})`);
    assert.equal(res.code, "cooldown");
    assert.equal(reads, 2);
    await wait(
      () => j(`!document.querySelector('[data-rdp-refresh]').disabled`),
      "second cooldown clears",
    );
    let release;
    gate = new Promise((r) => {
      release = r;
    });
    const pending = new Promise((r) => {
      started = r;
    });
    const complete = new Promise((r) => {
      returned = r;
    });
    await get();
    await pending;
    const busy = await j(`window.portico.rdp.hostMetrics(${q(id)})`);
    assert.equal(busy.code, "busy");
    await close();
    await show();
    release();
    await complete;
    await j(
      `new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`,
    );
    assert(
      await j(
        `!document.querySelector('.rdp-sample')&&!document.querySelector('[data-reason]')`,
      ),
      "stale sample from dismissed panel",
    );
    assert.equal(asks, 2);
    assert.equal(reads, 3);
    assert.equal(localSamples, 2);
    await j(`document.querySelector('.tab-close').click()`);
    await wait(
      () => j(`!document.querySelector('.rdp-workspace')`),
      "tab closed",
    );
    const ended = await j(`window.portico.rdp.hostMetrics(${q(id)})`);
    assert.equal(ended.code, "ended");
    fs.writeFileSync(
      path.join(output, "rdp-monitor-ui.json"),
      JSON.stringify(
        {
          passed: true,
          isolated: true,
          rdp: "inert",
          collector: "real-localhost-only",
          remoteConnections: 0,
          prompts: asks,
          localSamples,
          renderedCpuRamVolumes: true,
          refused: ["declined", "access", "cooldown", "busy", "ended"],
          staleResultDiscarded: true,
          main,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    console.log("RDP_MONITOR_UI_PASS");
    clearTimeout(watchdog);
    app.exit(0);
  } catch (e) {
    console.error(e?.message || "monitor UI failed");
    clearTimeout(watchdog);
    app.exit(1);
  }
});
