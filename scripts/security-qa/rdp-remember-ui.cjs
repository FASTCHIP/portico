"use strict";
const { app, BrowserWindow, dialog } = require("electron"),
  { profile, output, tmp } = require("./env.cjs");
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const target = path.resolve(
  process.env.PORTICO_QA_APP_MAIN ||
    path.join(__dirname, "../../dist-electron/main.js"),
);
require(target);
const q = JSON.stringify,
  delay = (ms) => new Promise((r) => setTimeout(r, ms)),
  timer = setTimeout(() => {
    console.error("RDP sign-in storage timeout");
    app.exit(3);
  }, 47000);
app.whenReady().then(async () => {
  try {
    const file = fs.realpathSync(process.env.PORTICO_QA_SETUP_FILE);
    assert.equal(file, path.join(tmp, "fixture-input.json"));
    const fixture = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.unlinkSync(file);
    assert.equal(fixture.host, "127.0.0.1");
    assert.equal(fixture.user, "fixture");
    assert(/^[0-9a-f]{40}$/.test(fixture.password));
    assert(/^[0-9a-f]{64}$/.test(fixture.certSha256));
    assert(
      Number.isInteger(fixture.port) &&
        fixture.port > 1024 &&
        fixture.port < 65536,
    );
    const pass = fixture.password,
      wrong = crypto.randomBytes(20).toString("hex"),
      named = "QA reusable login",
      expected = fixture.certSha256.match(/../g).join(":").toUpperCase();
    delete fixture.password;
    const w = BrowserWindow.getAllWindows()[0],
      wc = w.webContents,
      j = (x) => wc.executeJavaScript(x);
    let prompts = 0,
      accountConfirmations = 0,
      authenticated = 0,
      rejected = 0;
    const snap = () => j("window.portico.profiles.list().then(x=>x.sessions)"),
      book = () => j("window.portico.accounts.list()"),
      onDisk = () =>
        fs.readFileSync(path.join(profile, "profiles-v1.json"), "utf8");
    async function wait(f, label) {
      for (let i = 0; i < 220; i++) {
        if (await f().catch(() => false)) return;
        await delay(40);
      }
      throw Error("timeout: " + label);
    }
    const visible = (s) =>
      j(`!!document.querySelector(${q(s)})?.getClientRects().length`);
    async function set(s, v) {
      await j(
        `(()=>{const e=document.querySelector(${q(s)});if(!e||!e.getClientRects().length)throw Error('missing login field');const sel=e.tagName==='SELECT';Object.getOwnPropertyDescriptor(sel?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${q(v)});e.dispatchEvent(new Event(sel?'change':'input',{bubbles:true}));return true})()`,
      );
    }
    await wait(() => visible("#new-session"), "app");
    dialog.showMessageBox = async (_w, o) => {
      assert.equal(o.defaultId, 0);
      assert.equal(o.cancelId, 0);
      if (o.message === "Использовать сохранённую учётную запись?") {
        assert.deepEqual(o.detail.split("\n"), [
          "Запись: " + named,
          "Логин: fixture",
          "Сервер RDP: 127.0.0.1:" + fixture.port,
        ]);
        accountConfirmations++;
        return { response: 1 };
      }
      assert.equal(
        o.detail,
        "127.0.0.1:" + fixture.port + "\nSHA-256: " + expected,
      );
      prompts++;
      return { response: 1 };
    };
    const labels = ["do-not-store", "session-only", "book", "collision"];
    for (const id of labels) {
      await j(
        `window.portico.profiles.save(${q({ id, name: id, protocol: "rdp", cfg: { host: "127.0.0.1", port: fixture.port, username: "fixture", auth: "password", rdpSize: "1024x768" } })})`,
      );
    }
    await new Promise((resolve) => {
      wc.once("did-finish-load", resolve);
      wc.reload();
    });
    await wait(() => visible(".home-session"), "saved fixture sessions");
    async function open(id) {
      await j(
        `(()=>{const b=[...document.querySelectorAll('.home-session')].find(e=>e.textContent.includes(${q(id)}));if(!b)throw Error('missing saved session');b.click();return true})()`,
      );
      await wait(() => visible(".pc-login"), "sign-in form");
      assert.equal(
        await j('document.querySelector(".pc-login select").value'),
        "ask",
      );
    }
    async function connect(scope, pw, alias) {
      await set(".pc-login select", scope);
      if (alias) await set(".pc-login input:not([type=password])", alias);
      if (!pw) throw Error("missing fixture secret");
      await set(".pc-login input[type=password]", pw);
      assert(!(await j('document.querySelector(".pc-login button").disabled')));
      await j('document.querySelector(".pc-login button").click();true');
    }
    async function frame() {
      await wait(
        () =>
          j(
            `(()=>{const c=document.querySelector('canvas[tabindex="0"]');if(!c||!c.getClientRects().length||c.width!==1024||c.height!==768)return false;const p=c.getContext('2d').getImageData(0,0,1,1).data;return p[0]===153&&p[1]===85&&p[2]===51})()`,
          ),
        "authenticated painted desktop",
      );
      authenticated++;
    }
    async function shut() {
      await j('document.querySelector(".tab-close").click();true');
      await wait(() => visible(".home-session"), "closed tab");
      assert(!(await visible(".pc-login")));
    }
    async function marker(id) {
      return (await snap()).find((p) => p.id === id).cfg.hasPassword;
    }
    await open("do-not-store");
    wc.debugger.attach("1.3");
    try {
      const clip = await j(
        `(()=>{const f=document.querySelector('.pc-login'),r=f.getBoundingClientRect();if(f.querySelector('input[type=password]').value)throw Error('capture must precede password entry');const x=Math.max(0,Math.floor(r.left)-4),y=Math.max(0,Math.floor(r.top)-4);return {x,y,width:Math.min(innerWidth-x,Math.ceil(r.right)-x+4),height:Math.min(innerHeight-y,Math.ceil(r.bottom)-y+4),scale:1}})()`,
      );
      const frame = await wc.debugger.sendCommand("Page.captureScreenshot", {
        format: "png",
        clip,
      });
      const raw = Buffer.from(frame.data, "base64");
      assert(raw.length > 1700);
      fs.writeFileSync(path.join(output, "08-rdp-sign-in.png"), raw, {
        flag: "wx",
      });
    } finally {
      wc.debugger.detach();
    }
    await connect("book", wrong, "Should not exist");
    await wait(() => visible(".pc-login"), "incorrect secret rejected");
    assert(
      await j(
        'document.querySelector(".pc-login").parentElement.innerText.includes("0x20014")',
      ),
    );
    assert(!(await marker("do-not-store")));
    assert.equal((await book()).length, 0);
    rejected++;
    assert.equal(
      await j('document.querySelector(".pc-login select").value'),
      "ask",
    );
    await connect("ask", pass);
    await frame();
    assert(!(await marker("do-not-store")));
    assert.equal((await book()).length, 0);
    await shut();
    await open("session-only");
    await connect("session", pass);
    await frame();
    await wait(() => marker("session-only"), "session password stored");
    assert.equal((await book()).length, 0);
    await shut();
    await open("book");
    await connect("book", pass, named);
    await frame();
    await wait(
      async () => (await book()).some((a) => a.name === named),
      "named entry stored",
    );
    assert(await marker("book"));
    assert.equal((await book()).length, 1);
    assert.deepEqual(Object.keys((await book())[0]).sort(), [
      "id",
      "name",
      "username",
    ]);
    await shut();
    await open("collision");
    await connect("book", pass, named);
    await frame();
    await wait(
      () =>
        j(
          'document.querySelector("p.pc-note[role=status]")?.textContent.includes("пароль не сохранён")',
        ),
      "duplicate does not look like success",
    );
    assert(!(await marker("collision")));
    assert.equal((await book()).length, 1);
    await shut();
    await new Promise((resolve) => {
      wc.once("did-finish-load", resolve);
      wc.reload();
    });
    await wait(() => visible(".home-session"), "reload");
    const data = JSON.stringify([await snap(), await book()]) + onDisk();
    assert(!data.includes(pass) && !data.includes(wrong));
    assert(
      (await marker("session-only")) &&
        (await marker("book")) &&
        !(await marker("do-not-store")) &&
        !(await marker("collision")),
    );
    assert.equal((await book()).length, 1);
    assert.equal(prompts, 1);
    // The post-sign-in password must work after reload, without ever typing it again.
    await j(
      `(()=>{const b=[...document.querySelectorAll('.home-session')].find(el=>el.textContent.includes('session-only'));if(!b)throw Error('missing session');b.click();return true})()`,
    );
    await frame();
    await shut();
    // Use the named account just created by the login dialog in a DIFFERENT bookmark, via the actual editor.
    await j('document.querySelector("#new-session").click();true');
    await wait(() => visible("#protocol-rdp"), "new editor");
    await j('document.querySelector("#protocol-rdp").click();true');
    await wait(() => visible("#rdp-editor[open]"), "RDP editor");
    await set("#rdp-host", "127.0.0.1");
    await set("#rdp-port", String(fixture.port));
    const account = (await book())[0];
    await wait(
      () =>
        j(
          `!!document.querySelector('#session-account option[value="acct:${account.id}"]')`,
        ),
      "account option",
    );
    await set("#session-account", "acct:" + account.id);
    assert(!(await visible("#session-password")));
    // The fixture pixel oracle below expects exactly this viewport, not the new editor's default 1280x720.
    await j('document.querySelector("#rdp-tab-display").click();true');
    await set("#rdp-size", "1024x768");
    await j('document.querySelector("#rdp-tab-bookmark").click();true');
    await set("#connection-name", "Reuse without retyping");
    await j('document.querySelector("#rdp-connect").click();true');
    await frame();
    await shut();
    assert.equal(accountConfirmations, 1);
    assert.equal((await book()).length, 1);
    assert.equal(prompts, 1);
    assert(
      (await snap()).find((x) => x.name === "Reuse without retyping")?.cfg
        .hasPassword,
    );
    const r = {
      passed: true,
      authenticated,
      rejected,
      prompts,
      accountConfirmations,
      repeatLoginWithoutTyping: true,
      namedAccountWorkedInAnotherSession: true,
      duplicateAtomic: true,
      cleartextAbsent: true,
      scope: "isolated-loopback-NLA",
      main: target,
    };
    fs.writeFileSync(
      path.join(output, "rdp-remember.json"),
      JSON.stringify(r, null, 2),
      { flag: "wx" },
    );
    console.log("RDP_REMEMBER_PASS");
    clearTimeout(timer);
    app.exit(0);
  } catch (e) {
    console.error(e?.message || "RDP sign-in test failed");
    clearTimeout(timer);
    app.exit(1);
  }
});
