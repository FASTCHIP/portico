const { app, BrowserWindow, dialog } = require("electron"),
  fs = require("fs"),
  path = require("path"),
  assert = require("assert/strict");
const { profile, base } = require("./env.cjs");
let peer;
const src = path.join(base, "upload.txt"),
  dst = path.join(base, "welcome.txt");
fs.writeFileSync(src, Buffer.from([1, 0, 255, 77]));
dialog.showOpenDialog = async (_, o) => ({
  canceled: false,
  filePaths: [o.properties.includes("openDirectory") ? base : src],
});
require("../../dist-electron/main.js");
app.whenReady().then(async () => {
  try {
    peer = await require("./fixture.cjs").start();
    assert.equal(peer.HOST, "127.0.0.1");
    fs.writeFileSync(
      path.join(profile, "known_hosts.json"),
      JSON.stringify(peer.pins),
    );
    const w = BrowserWindow.getAllWindows()[0].webContents,
      j = (s) => w.executeJavaScript(s),
      api = (n, ...args) =>
        j(
          "window.portico." +
            n +
            "(" +
            args.map((x) => JSON.stringify(x)).join(",") +
            ")",
        );
    const wait = async (f, n) => {
      for (let i = 0; i < 180; i++) {
        if (await f()) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw Error(n);
    };
    await wait(
      () => j('!!document.querySelector("#account-book")').catch(() => false),
      "home",
    );
    await api("profiles.save", {
      id: "ui-fixture",
      name: "QASERVER",
      protocol: "ssh",
      cfg: {
        host: peer.HOST,
        port: peer.targetPort,
        username: "fixture",
        password: peer.password,
        auth: "password",
      },
    });
    w.reload();
    await wait(
      () =>
        j(
          '!![...document.querySelectorAll(".home-session")].find(x=>x.textContent.includes("QASERVER"))',
        ).catch(() => false),
      "reloaded",
    );
    await j('document.querySelector(".home-session").click()');
    await wait(
      () => j('!!document.querySelector(".sftp-entry")'),
      "automatic SFTP",
    );
    const row = (n) =>
      `[...document.querySelectorAll('.sftp-entry')].find(e=>e.querySelector('.sftp-name').textContent===${JSON.stringify(n)})`;
    await j(row("docs") + '.querySelector("button").click()');
    await wait(() => j("!!(" + row("nested.txt") + ")"), "lazy child");
    await j(row("welcome.txt") + '.querySelector("button").click()');
    await wait(() => Promise.resolve(fs.existsSync(dst)), "download");
    assert.deepEqual(fs.readFileSync(dst), peer.files.get("/welcome.txt"));
    await wait(
      () =>
        j(
          '!document.querySelector(".sftp-pathrow button:last-child").disabled',
        ),
      "upload enabled",
    );
    await j(
      'document.querySelector(".sftp-pathrow button:last-child").click()',
    );
    await wait(() => Promise.resolve(peer.files.has("/upload.txt")), "upload");
    assert.deepEqual(peer.files.get("/upload.txt"), fs.readFileSync(src));
    await wait(
      () =>
        j(
          '!document.querySelector(".sftp-pathrow button:last-child").disabled',
        ),
      "ready for drop",
    );
    await j(
      `const fileInput=document.createElement('input');fileInput.type='file';fileInput.id='qa-drop';document.body.appendChild(fileInput);void 0`,
    );
    w.debugger.attach();
    const doc = await w.debugger.sendCommand("DOM.getDocument");
    const field = await w.debugger.sendCommand("DOM.querySelector", {
      nodeId: doc.root.nodeId,
      selector: "#qa-drop",
    });
    await w.debugger.sendCommand("DOM.setFileInputFiles", {
      nodeId: field.nodeId,
      files: [src],
    });
    w.debugger.detach();
    let approve = false,
      asked = 0;
    dialog.showMessageBox = async () => {
      asked++;
      return { response: approve ? 1 : 0 };
    };
    const drop = () =>
      j(
        `(()=>{const dt=new DataTransfer();dt.items.add(document.querySelector('#qa-drop').files[0]);document.querySelector('[data-drop-dir="/docs"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));})()`,
      );
    await drop();
    await wait(() => asked === 1, "confirmation");
    await wait(
      () =>
        j(
          '!document.querySelector(".sftp-pathrow button:last-child").disabled',
        ),
      "denied",
    );
    assert(!peer.files.has("/docs/upload.txt"));
    approve = true;
    await drop();
    await wait(
      () => peer.files.has("/docs/upload.txt"),
      "drop into docs",
    ).catch(async (e) => {
      throw Error(
        e.message +
          " " +
          (await j(`document.querySelector('.sftp-error')?.textContent`)) +
          " " +
          asked,
      );
    });
    assert.deepEqual(peer.files.get("/docs/upload.txt"), fs.readFileSync(src));
    console.log("SFTP_DROP_PASS: denied then approved into nested folder");
    await j('document.querySelector("#account-book").click()');
    const click = async (sel) => {
      await wait(
        () =>
          j(
            `(()=>{const b=document.querySelector(${JSON.stringify(sel)});return !!b&&b.getClientRects().length>0&&!b.disabled})()`,
          ),
        sel,
      );
      await j(`document.querySelector(${JSON.stringify(sel)}).click();true`);
    };
    await click("#book-tab-sessions");
    await click("#acct-row-ui-fixture");
    await click("#acct-promote");
    await click("#acct-commit");
    await wait(
      async () => (await api("accounts.list")).length === 1,
      "promoted",
    );
    await click("#acct-edit");
    await wait(
      () => j(`document.querySelector('#acct-name')?.value==='QASERVER'`),
      "edit correct account",
    );
    await j(
      `(()=>{const b=document.querySelector('#acct-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(b,'QASERVER edited');b.dispatchEvent(new Event('input',{bubbles:true}));return true})()`,
    );
    await click("#acct-commit");
    await wait(
      async () => (await api("accounts.list"))[0]?.name === "QASERVER edited",
      "metadata edit committed",
    );
    assert(!JSON.stringify(await api("accounts.list")).includes(peer.password));
    console.log(
      "PASS: auto-SFTP, nested directory, download/upload byte equality, session password promoted and named account edited",
    );
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  } finally {
    peer?.close();
  }
});
