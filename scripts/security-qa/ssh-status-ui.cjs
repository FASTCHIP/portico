"use strict";
const { app, BrowserWindow } = require("electron"),
  path = require("node:path"),
  fs = require("node:fs"),
  A = require("node:assert/strict");
const { profile, output } = require("./env.cjs"),
  { start } = require("./ssh-metrics-peer.cjs");
const main = path.resolve(
  process.env.PORTICO_QA_APP_MAIN ||
    path.join(__dirname, "../../dist-electron/main.js"),
);
const expected = require("./ssh-status-checks.json"),
  marked = [],
  mark = (x) => {
    A(expected.includes(x));
    A(!marked.includes(x));
    marked.push(x);
  };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  q = JSON.stringify;
let alpha, beta, timer;
require(main);
app.whenReady().then(async () => {
  try {
    timer = setTimeout(() => {
      console.error("SSH status workflow timeout: " + marked.join(" / "));
      app.exit(3);
    }, 74000);
    A.equal(path.resolve(app.getPath("userData")), path.resolve(profile));
    A.equal(path.resolve(app.getPath("sessionData")), path.resolve(profile));
    [alpha, beta] = await Promise.all([start("Alpha"), start("Beta")]);
    const servers = { Alpha: alpha, Beta: beta };
    A(
      alpha.host === "127.0.0.1" &&
        beta.host === "127.0.0.1" &&
        alpha.port !== beta.port,
    );
    fs.writeFileSync(
      path.join(profile, "known_hosts.json"),
      JSON.stringify(
        Object.fromEntries(
          [alpha, beta].map((p) => [p.host + ":" + p.port, p.pin]),
        ),
      ),
      { flag: "wx" },
    );
    const w = BrowserWindow.getAllWindows()[0],
      wc = w.webContents,
      j = (e) => wc.executeJavaScript(e);
    wc.debugger.attach("1.3");
    const rpc = (m, p = {}) => wc.debugger.sendCommand(m, p);
    await rpc("Page.bringToFront");
    await rpc("Emulation.setFocusEmulationEnabled", { enabled: true });
    const wait = async (fn, label, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try {
          if (await fn()) return;
        } catch {}
        await sleep(45);
      }
      throw Error("timed out: " + label);
    };
    const waitx = (e, n, ms) => wait(() => j(e), n, ms),
      click = (s) => require("./dialog-pointer.cjs")(j, rpc, s),
      round = () =>
        j(
          `new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`,
        );
    const snap = () =>
      j(
        `(()=>{const s=document.querySelector('.ssh-strip');return {state:s?.dataset.sshState,pane:s?.dataset.pane,title:s?.title,v:Object.fromEntries([...(s?.querySelectorAll('[data-ssh-metric]')||[])].map(x=>[x.dataset.sshMetric,x.querySelector('.ssh-value').textContent]))}})()`,
      );
    const val = (cpu, ram) =>
      wait(
        async () => {
          const v = await snap();
          return (
            v.state === "live" && v.v.cpu === cpu && v.v.ram.startsWith(ram)
          );
        },
        "visible CPU " + cpu + " RAM " + ram,
      );
    const hidden = () =>
      waitx(`!document.querySelector('.ssh-strip')`, "metrics absent");
    const tab = (name) =>
      j(
        `[...document.querySelectorAll('.tab')].find(t=>t.querySelector('.tab-title').textContent===${q(name)}).click();true`,
      );
    const open = async (name) => {
      await tab("Home");
      await waitx(
        `!![...document.querySelectorAll('.home-session')].find(t=>t.textContent.includes(${q(name)}))`,
        "visible saved " + name,
      );
      await j(
        `[...document.querySelectorAll('.home-session')].find(t=>t.textContent.includes(${q(name)})).click();true`,
      );
    };
    const pref = async (enabled) => {
      await click("#preferences");
      await waitx(
        `document.querySelector('dialog[open] #pref-ssh-metrics')!==null`,
        "settings",
      );
      if (
        (await j(`document.querySelector('#pref-ssh-metrics').checked`)) !==
        enabled
      )
        await click("#pref-ssh-metrics");
      await click("#pref-save");
      await waitx(
        `JSON.parse(localStorage.getItem('portico.preferences')).sshMetrics===${enabled}`,
        "preference persisted",
      );
    };
    const geo = () =>
      j(
        `(()=>{const r=e=>{const x=e.getBoundingClientRect();return [x.x,x.y,x.width,x.height]};return {foot:r(document.querySelector('.statusbar')),term:r([...document.querySelectorAll('.terminal-host')].find(e=>e.getClientRects().length))}})()`,
      );
    const shot = async (name, strip = false) => {
      const clip = await j(
        strip
          ? `(()=>{const r=document.querySelector('.statusbar').getBoundingClientRect();return {x:0,y:Math.max(0,Math.floor(r.top)-5),width:innerWidth,height:Math.floor(innerHeight-Math.floor(r.top)+5),scale:1}})()`
          : `({x:0,y:0,width:innerWidth,height:innerHeight,scale:1})`,
      );
      const b = Buffer.from(
        (await rpc("Page.captureScreenshot", { format: "png", clip })).data,
        "base64",
      );
      A(b.length > 1200);
      fs.writeFileSync(path.join(output, name + ".png"), b, { flag: "wx" });
    };
    const compact = async (full) => {
      const ok = await j(
        `(()=>{const f=document.querySelector('.statusbar'),s=document.querySelector('.ssh-strip'),r=s.getBoundingClientRect(),end=document.querySelector('.status-right').getBoundingClientRect(),visible=[...s.querySelectorAll('[data-ssh-metric]')].filter(e=>e.getClientRects().length),names=visible.map(e=>e.dataset.sshMetric),box=visible.map(e=>e.getBoundingClientRect());return {names,valid:box.every(b=>b.left>=r.left-.1&&b.right<=r.right+.1&&Math.abs(b.top-box[0].top)<1&&b.bottom<=f.getBoundingClientRect().bottom)&&r.right<=end.left+1&&end.right<=innerWidth+1}})()`,
      );
      A(ok.valid, "footer overlaps or clips at current width: " + q(ok));
      A(ok.names.includes("cpu") && ok.names.includes("ram"));
      if (full) A.equal(ok.names.length, 4);
      else A(ok.names.length < 4);
    };
    await waitx(`!!document.querySelector('#preferences')`, "initialized");
    await hidden();
    mark("no SSH metrics on Home");
    for (const [name, p] of Object.entries(servers))
      await j(
        `window.portico.profiles.save(${q({ id: "qa-ssh-" + name, name, protocol: "ssh", cfg: { host: p.host, port: p.port, username: "fixture", auth: "password", password: p.password } })})`,
      );
    await j(
      `window.portico.profiles.save(${q({ id: "qa-other-rdp", name: "RDP QA", protocol: "rdp", cfg: { host: "127.0.0.1", port: 3389, username: "fixture", auth: "password" } })})`,
    );
    async function reload() {
      const loaded = new Promise((r) => wc.once("did-finish-load", r));
      wc.reload();
      await loaded;
      await waitx(
        `!!document.querySelector('.home-session')`,
        "profiles after reload",
      );
    }
    await reload();
    await open("Alpha");
    await val("23%", "8 / 16");
    A.equal(alpha.trace.auth, 1);
    mark("automatic readings and separately calculated CPU");
    let v = await snap(),
      idA = v.pane;
    A.equal(v.v.disk, "78%");
    A(v.v.uptime.startsWith("2д"));
    mark("root filesystem and uptime");
    A(
      v.title.includes("QA CPU Alpha 1") &&
        v.title.includes("Linux QA Alpha") &&
        v.title.includes("8") &&
        v.title.includes("0,25"),
    );
    mark("static CPU and system details");
    await waitx(`!!document.querySelector('.sftp-entry')`, "real SFTP tree");
    A.equal(alpha.trace.peers[0].sftps, 1);
    const base = await geo(),
      n = alpha.trace.peers[0].stat;
    await wait(
      () => alpha.trace.peers[0].stat > n,
      "actual subsequent five second poll",
      8100,
    );
    mark("real periodic second interval");
    await compact(true);
    await shot("01-ssh-status-light");
    await click("#theme-toggle");
    await waitx(`document.documentElement.dataset.theme==='dark'`, "dark mode");
    await compact(true);
    await shot("02-ssh-status-dark");
    await shot("03-ssh-status-line", true);
    mark("dark and light one-line layout");
    await rpc("Emulation.setDeviceMetricsOverride", {
      width: 600,
      height: 550,
      mobile: false,
      deviceScaleFactor: 1,
    });
    await round();
    await compact(false);
    await shot("04-ssh-status-narrow", true);
    await rpc("Emulation.clearDeviceMetricsOverride");
    await round();
    mark("narrow width keeps CPU and RAM");
    await click("#ui-language");
    await waitx(
      `document.querySelector('.ssh-uptime .ssh-label')?.textContent==='Uptime'`,
      "English labels",
    );
    await click("#ui-language");
    A.equal(alpha.trace.auth, 1);
    mark("English labels without reconnect");
    await pref(false);
    await hidden();
    await round();
    const clean = await geo();
    for (const key of ["foot", "term"])
      for (let i = 0; i < 4; i++)
        A(
          Math.abs(clean[key][i] - base[key][i]) < 0.2,
          "metrics change " + key + " bounds " + q([base, clean]),
        );
    mark("one shared SFTP subsystem and unchanged terminal height");
    const opens = alpha.trace.opens;
    await sleep(5300);
    A.equal(alpha.trace.opens, opens);
    mark("disabled polling stays stopped");
    await pref(true);
    await val("23%", "8 / 16");
    A.equal(alpha.trace.auth, 1);
    mark("reenable without reconnect");
    let release;
    alpha.gate.hold = (fn) => {
      release = fn;
    };
    await wait(() => !!release, "pending Alpha sample", 7000);
    await open("Beta");
    await val("61%", "4 / 8");
    const bId = (await snap()).pane,
      stoppedAt = alpha.trace.peers[0].stat;
    release();
    await sleep(200);
    A.equal((await snap()).pane, bId);
    A.equal((await snap()).v.cpu, "61%");
    A(!(await snap()).title.includes("Alpha"));
    mark("late A reply cannot replace B");
    A.equal((await snap()).v.disk, "—");
    mark("missing disk is not zero");
    await tab("Alpha");
    await val("23%", "8 / 16");
    await j(
      `[...document.querySelectorAll('.toolbar button')].find(e=>e.textContent.includes('Split')).click();true`,
    );
    await wait(
      () => alpha.trace.peers.length === 2 && alpha.trace.peers[1].shells === 1,
      "split SSH login",
    );
    await j(
      `(()=>{const panes=[...document.querySelectorAll('.terminal-wrap')].filter(x=>x.getClientRects().length);if(panes.length!==2)throw Error('split');panes[1].dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));return true})()`,
    );
    await val("23%", "16 / 32");
    A.notEqual((await snap()).pane, idA);
    A((await snap()).title.includes("QA CPU Alpha 2"));
    A.equal(alpha.trace.peers[1].sftps, 1);
    await j(
      `[...document.querySelectorAll('.terminal-wrap')].filter(x=>x.getClientRects().length)[0].dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));true`,
    );
    await val("23%", "8 / 16");
    A.equal((await snap()).pane, idA);
    mark("focused split uses correct independent session");
    await tab("Home");
    await hidden();
    beta.gate.proc = false;
    await tab("Beta");
    await waitx(
      `document.querySelector('[data-ssh-state="unavailable"]')!==null`,
      "Linux counters refused",
    );
    await waitx(
      `!!document.querySelector('.sftp-entry')`,
      "SFTP still available",
    );
    await j(`window.portico.ssh.write(${q(bId)},'PING\\n')`);
    await wait(
      () => beta.trace.commands.some((t) => t.trim() === "PING"),
      "human shell unaffected",
    );
    A(!(await snap()).v.cpu);
    mark("Linux counters denied without losing SFTP or shell");
    beta.gate.proc = true;
    await click(".ssh-retry");
    await val("61%", "4 / 8");
    A.equal(beta.trace.auth, 1);
    mark("manual retry recovers");
    await open("RDP QA");
    await waitx(
      `!!document.querySelector('.rdp-workspace')`,
      "RDP editor waiting no start",
    );
    await hidden();
    await tab("Home");
    await hidden();
    const quiet = alpha.trace.opens + beta.trace.opens;
    await sleep(5300);
    A.equal(alpha.trace.opens + beta.trace.opens, quiet);
    mark("Home and RDP do not show or poll SSH");
    await tab("Beta");
    await val("61%", "4 / 8");
    beta.close();
    await hidden();
    await waitx(
      `document.querySelector('.tab.active').classList.contains('dead')`,
      "dead tab",
    );
    mark("disconnected tab has no stale metrics");
    await tab("Alpha");
    await val("23%", "8 / 16");
    await pref(false);
    await hidden();
    await reload();
    await open("Alpha");
    await waitx(
      `!!document.querySelector('.sftp-entry')`,
      "SFTP after fresh renderer",
    );
    await hidden();
    A.equal(
      await j(
        `JSON.parse(localStorage.getItem('portico.preferences')).sshMetrics`,
      ),
      false,
    );
    mark("disabled preference survives reload");
    A.deepEqual([...marked].sort(), [...expected].sort());
    A.equal(
      alpha.trace.exec +
        beta.trace.exec +
        alpha.trace.unexpected +
        beta.trace.unexpected,
      0,
    );
    A.deepEqual(alpha.trace.commands, []);
    A.deepEqual(
      beta.trace.commands.map((x) => x.trim()),
      ["PING"],
    );
    A(
      [...alpha.trace.peers, ...beta.trace.peers].every(
        (p) => p.sftps === 1 && p.shells === 1,
      ),
    );
    A(alpha.trace.diskRequests > 0 && beta.trace.diskRequests === 0);
    A(alpha.trace.peers[0].stat >= stoppedAt);
    wc.debugger.detach();
    fs.writeFileSync(
      path.join(output, "ssh-status-ui.json"),
      JSON.stringify(
        {
          passed: true,
          loopbackOnly: true,
          peers: 2,
          oneSftpPerSsh: true,
          readOnly: true,
          noPollWhenDisabled: true,
          noCrossPane: true,
          footerUnchanged: true,
          footerCssPixels: base.foot[3],
          terminalHeightOn: base.term[3],
          terminalHeightOff: clean.term[3],
          refusalDidNotCloseShell: true,
          fixtureData: true,
          checks: marked,
          main,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    console.log("SSH_STATUS_PASS", marked.length);
    clearTimeout(timer);
    alpha.close();
    app.exit(0);
  } catch (e) {
    console.error(
      "SSH status failed:",
      e.message,
      "; last check:",
      marked.at(-1) || "none",
    );
    clearTimeout(timer);
    try {
      alpha?.close();
      beta?.close();
    } catch {}
    app.exit(1);
  }
});
