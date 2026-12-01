// Exercise packaged main+preload, real SSH/SFTP on loopback, synthetic quota and metadata faults.
const { app, BrowserWindow } = require("electron");
const { base, profile, output } = require("./env.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const legacy = process.env.PORTICO_QA_APP_MAIN;
require(legacy ? path.resolve(legacy) : "../../dist-electron/main.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
let peer;
const timer = setTimeout(() => {
  console.error("atomic SFTP QA timed out");
  app.exit(4);
}, 45000);
app.whenReady().then(async () => {
  try {
    assert.equal(path.resolve(app.getPath("userData")), path.resolve(profile));
    peer = await require("./fixture.cjs").start();
    assert.equal(peer.HOST, "127.0.0.1");
    fs.writeFileSync(path.join(profile, "known_hosts.json"), JSON.stringify(peer.pins));
    const wc = BrowserWindow.getAllWindows()[0].webContents,
      js = (s) => wc.executeJavaScript(s);
    for (
      let i = 0;
      i < 150 && !(await js('!!document.querySelector("#account-book")').catch(() => false));
      i++
    )
      await sleep(50);
    const call = (method, ...args) =>
      js(`window.portico.${method}(${args.map((x) => JSON.stringify(x)).join(",")})`);
    await call("profiles.save", {
      id: "qa-profile",
      name: "QA",
      protocol: "ssh",
      cfg: {
        host: peer.HOST,
        port: peer.targetPort,
        username: "fixture",
        auth: "password",
        password: peer.password,
      },
    });
    const sid = "qa-atomic",
      target = "/welcome.txt";
    assert((await call("ssh.connect", sid, "qa-profile")).ok);
    const open = () => call("sftp.editOpen", sid, "/", "welcome.txt");
    const save = (d, b) => call("sftp.editSave", d.token, b.toString("utf8"));
    const attempt = async (d, b) => {
      try {
        await save(d, b);
      } catch (e) {
        return String(e);
      }
      throw Error("expected rejection");
    };
    function checkDraft(msg, b) {
      const m = /локальная копия:\s*([^\r\n]+)/u.exec(msg);
      assert(m, "recovery path returned");
      const dest = path.resolve(m[1].trim());
      assert(dest.startsWith(base + path.sep));
      assert.deepEqual(fs.readFileSync(dest), b);
      return dest;
    }
    const isClean = () =>
      assert.deepEqual(
        [...peer.files.keys()].filter((x) => x.endsWith(".part")),
        [],
      );
    {
      const prev = Buffer.alloc(49152, 65),
        next = Buffer.alloc(49152, 66);
      peer.files.set(target, prev);
      const d = await open();
      const msg = await attempt(d, next);
      assert(peer.files.get(target).equals(prev), "original changed after failed multi-block save");
      const local = checkDraft(msg, next);
      await call("sftp.editClose", d.token);
      assert(fs.existsSync(local));
      isClean();
      assert.equal(peer.telemetry.editBytesAccepted, 32768);
      checks.push("quota: prior bytes intact, full draft and no part file");
    }
    {
      peer.files.set(target, Buffer.from("before"));
      const d = await open(),
        next = Buffer.from("after");
      assert.equal(await save(d, next), true);
      assert.deepEqual(peer.files.get(target), next);
      assert.equal(peer.gate.lastEditMode, 0o100751);
      assert.equal(peer.telemetry.editCommits, 1);
      assert.equal(await save(d, Buffer.alloc(0)), true);
      assert.equal(peer.files.get(target).length, 0);
      isClean();
      await call("sftp.editClose", d.token);
      checks.push("exact successful replacement twice, including empty file, mode and identity verified");
    }
    for (const kind of ["rejectRename", "ignoreMode", "denyOwner", "lateConflict"]) {
      const old = Buffer.from("base"),
        next = Buffer.from("new content"),
        external = Buffer.from("other writer");
      peer.files.set(target, old);
      const d = await open();
      peer.gate.editFault = kind;
      try {
        const msg = await attempt(d, next);
        checkDraft(msg, next);
        assert.deepEqual(peer.files.get(target), kind === "lateConflict" ? external : old);
        isClean();
        await call("sftp.editClose", d.token);
      } finally {
        peer.gate.editFault = null;
      }
      checks.push(kind + ": original or concurrent version preserved");
    }
    {
      peer.files.set(target, Buffer.from("prev"));
      const d = await open(),
        next = Buffer.from("committed without acknowledgement");
      peer.gate.editFault = "lostAck";
      try {
        const msg = await attempt(d, next);
        assert(msg.includes("откройте файл заново"));
        checkDraft(msg, next);
        assert.deepEqual(peer.files.get(target), next);
        await call("sftp.editClose", d.token);
      } finally {
        peer.gate.editFault = null;
      }
      isClean();
      checks.push("missing positive acknowledgement: complete new version, full draft, no retry");
    }
    {
      const prev = Buffer.alloc(49152, 65),
        next = Buffer.alloc(49152, 67);
      peer.files.set(target, prev);
      const d = await open();
      peer.gate.editFault = "dropChannel";
      const pending = attempt(d, next);
      let deadline;
      try {
        const msg = await Promise.race([
          pending,
          new Promise((_, reject) => {
            deadline = setTimeout(() => reject(Error("lost SFTP channel: save never settled")), 4000);
          }),
        ]);
        checkDraft(msg, next);
        assert.deepEqual(peer.files.get(target), prev);
        await call("sftp.editClose", d.token);
        checks.push("real SFTP channel closed during write: save returns, original intact, draft recovered");
      } finally {
        clearTimeout(deadline);
        peer.gate.editFault = null;
      }
      // An interrupted server may retain an uncommitted part. Only the fixture owner cleans its private directory.
      for (const p of [...peer.files.keys()]) if (p.endsWith(".part")) peer.files.delete(p);
      const reopened = await open();
      assert.equal(reopened.text, prev.toString());
      await call("sftp.editClose", reopened.token);
      checks.push("new SFTP channel opens on the existing SSH session");
    }
    await call("ssh.disconnect", sid);
    peer.gate.advertiseRename = false;
    assert((await call("ssh.connect", sid, "qa-profile")).ok);
    {
      const prev = Buffer.from("no extension");
      peer.files.set(target, prev);
      const d = await open(),
        next = Buffer.from("changed");
      const msg = await attempt(d, next);
      assert(msg.includes("не поддерживает атомарную замену"));
      checkDraft(msg, next);
      assert.deepEqual(peer.files.get(target), prev);
      isClean();
      await call("sftp.editClose", d.token);
      checks.push("server without POSIX rename: refused without fallback");
    }
    assert.equal(peer.telemetry.originalWrites, 0);
    await call("ssh.disconnect", sid);
    const result = {
      checks,
      originalWrites: peer.telemetry.originalWrites,
      successfulRenames: peer.telemetry.editCommits,
      quotaBytes: 32768,
    };
    fs.writeFileSync(path.join(output, "sftp-save-atomic.json"), JSON.stringify(result, null, 2));
    console.log("ATOMIC_SFTP_PASS", JSON.stringify(result));
    clearTimeout(timer);
    peer.close();
    app.exit(0);
  } catch (e) {
    clearTimeout(timer);
    console.error(e.message);
    peer?.close();
    app.exit(1);
  }
});
