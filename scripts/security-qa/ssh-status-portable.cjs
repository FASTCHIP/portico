"use strict";
// Operates only on the already isolated ordinary portable EXE. No main-process monkeypatches.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { start } = require("./ssh-metrics-peer.cjs");
module.exports = async function ({ ev, rpc, waitFor, profile, out }) {
  const peer = await start("Alpha"),
    name = "SSH status — portable QA";
  try {
    assert.equal(peer.host, "127.0.0.1");
    fs.writeFileSync(
      path.join(profile, "known_hosts.json"),
      JSON.stringify({ [peer.host + ":" + peer.port]: peer.pin }),
      { flag: "wx" },
    );
    await ev(
      `window.portico.profiles.save(${JSON.stringify({ id: "qa-portable-ssh-metrics", name, protocol: "ssh", cfg: { host: peer.host, port: peer.port, username: "fixture", auth: "password", password: peer.password } })})`,
    );
    await rpc("Page.reload");
    await waitFor(async () => {
      try {
        return await ev(
          `[...document.querySelectorAll('.home-session')].some(e=>e.textContent.includes(${JSON.stringify(name)}))`,
        );
      } catch {
        return false;
      }
    }, "disposable SSH bookmark");
    await ev(
      `[...document.querySelectorAll('.home-session')].find(e=>e.textContent.includes(${JSON.stringify(name)})).click();true`,
    );
    await waitFor(
      () =>
        ev(
          `document.querySelector('.ssh-cpu .ssh-value')?.textContent==='23%' && !!document.querySelector('.sftp-entry')`,
        ),
      "live SSH counters and SFTP",
    );
    const sample = await ev(
      `(()=>{const root=document.querySelector('.ssh-strip');return {title:root.title,ram:root.querySelector('.ssh-ram .ssh-value').textContent,disk:root.querySelector('.ssh-disk .ssh-value').textContent,inFooter:root.parentElement.classList.contains('statusbar'),h:root.getBoundingClientRect().height}})()`,
    );
    assert(
      sample.title.includes("QA CPU Alpha 1") &&
        sample.ram.includes("8 / 16") &&
        sample.disk === "78%" &&
        sample.inFooter &&
        sample.h <= 20,
    );
    assert.equal(peer.trace.auth, 1);
    assert.equal(peer.trace.peers[0].sftps, 1);
    assert.equal(
      peer.trace.exec + peer.trace.unexpected + peer.trace.commands.length,
      0,
    );
    const clip = await ev(
      `(()=>{const f=document.querySelector('.statusbar').getBoundingClientRect();const y=Math.max(0,Math.floor(f.top)-4);return {x:0,y,width:innerWidth,height:Math.max(1,Math.floor(innerHeight-y)),scale:1}})()`,
    );
    const b = Buffer.from(
      (await rpc("Page.captureScreenshot", { format: "png", clip })).data,
      "base64",
    );
    assert(b.length > 1400);
    fs.writeFileSync(path.join(out, "08-ssh-status-line.png"), b, {
      flag: "wx",
    });
    await ev(`document.querySelector('.tab.active .tab-close').click();true`);
    await waitFor(
      () => ev(`!document.querySelector('.ssh-strip')`),
      "closed test session",
    );
    return {
      loopbackOnly: true,
      realSsh: true,
      realSftp: true,
      syntheticCounters: true,
      visibleCpuRamDisk: true,
      subsystems: peer.trace.peers[0].sftps,
      terminalCommands: peer.trace.commands.length,
    };
  } finally {
    peer.close();
  }
};
