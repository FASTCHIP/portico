"use strict";
const { app, BrowserWindow, dialog } = require("electron");
const { profile, output } = require("./env.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { runDialogFlow } = require("./rdp-dialog-flow.cjs");
const main = path.resolve(
  process.env.PORTICO_QA_APP_MAIN ||
    path.join(__dirname, "../../dist-electron/main.js"),
);
require(main);
const watchdog = setTimeout(() => {
  console.error("RDP editor workflow timeout");
  app.exit(3);
}, 75000);
app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0],
    wc = win.webContents,
    ev = (s) => wc.executeJavaScript(s);
  try {
    let pending = null,
      seen = false,
      promptCount = 0;
    const consent = {
      expect(name, user, host, port, allow) {
        assert(!pending);
        pending = { name, user, host, port, allow };
        seen = false;
      },
      verify() {
        assert(seen && !pending, "expected native confirmation");
      },
    };
    dialog.showMessageBox = async (w, o) => {
      assert.equal(w, win);
      assert(pending);
      assert.equal(o.defaultId, 0);
      assert.equal(o.cancelId, 0);
      assert.equal(o.message, "Использовать сохранённую учётную запись?");
      assert.deepEqual(o.detail.split("\n"), [
        "Запись: " + pending.name,
        "Логин: " + pending.user,
        "Сервер RDP: " + pending.host + ":" + pending.port,
      ]);
      const res = pending.allow;
      pending = null;
      seen = true;
      promptCount++;
      return { response: res ? 1 : 0 };
    };
    wc.debugger.attach("1.3");
    const rpc = (m, p = {}) => wc.debugger.sendCommand(m, p);
    const snapshot = async (n, s) => {
      const clip = await ev(
        `(()=>{const r=document.querySelector(${JSON.stringify(s)}).getBoundingClientRect();const x=Math.max(0,Math.floor(r.left)-4),y=Math.max(0,Math.floor(r.top)-4);return {x,y,width:Math.min(innerWidth-x,Math.ceil(r.right)-x+4),height:Math.min(innerHeight-y,Math.ceil(r.bottom)-y+4),scale:1}})()`,
      );
      const image = await rpc("Page.captureScreenshot", {
        format: "png",
        clip,
      });
      const b = Buffer.from(image.data, "base64");
      assert(b.length > 1700);
      fs.writeFileSync(path.join(output, n + ".png"), b, { flag: "wx" });
    };
    // Preserve the preferences regression verified by the original editor scenario, independent of RDP persistence.
    for (
      let i = 0;
      i < 150 &&
      !(await ev('!!document.querySelector("#preferences")').catch(
        () => false,
      ));
      i++
    )
      await new Promise((r) => setTimeout(r, 30));
    await ev('document.querySelector("#preferences").click();true');
    await ev(
      '(()=>{const e=document.getElementById("pref-size");e.value="18";e.dispatchEvent(new Event("change",{bubbles:true}));return true})()',
    );
    await ev('document.querySelector("#pref-save").click();true');
    await ev('document.querySelector("#preferences").click();true');
    assert.equal(
      await ev('document.querySelector("dialog[open] #pref-size").value'),
      "18",
    );
    await ev('document.querySelector("#pref-save").click();true');
    const click = (selector) =>
      require("./dialog-pointer.cjs")(ev, rpc, selector);
    const result = await runDialogFlow({
      eval: ev,
      click,
      consent,
      capture: snapshot,
      readProfile: () =>
        fs.readFileSync(path.join(profile, "profiles-v1.json"), "utf8"),
      reload: () =>
        new Promise((resolve) => {
          wc.once("did-finish-load", resolve);
          wc.reload();
        }),
      key: async (key) => {
        const vk = { Enter: 13, Escape: 27, Tab: 9 }[key];
        await rpc("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          key,
          code: key,
          windowsVirtualKeyCode: vk,
        });
        await rpc("Input.dispatchKeyEvent", {
          type: "keyUp",
          key,
          code: key,
          windowsVirtualKeyCode: vk,
        });
      },
      size: async (width, height) => {
        if (width)
          await rpc("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: false,
          });
        else await rpc("Emulation.clearDeviceMetricsOverride");
        await ev(
          "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))",
        );
      },
    });
    assert.equal(promptCount, 2);
    fs.writeFileSync(
      path.join(output, "rdp-dialog-flow.json"),
      JSON.stringify({ ...result, promptCount, main }, null, 2),
      { flag: "wx" },
    );
    console.log(
      "RDP_UI_PASS:",
      result.checks.length,
      "dialog checks; preferences; actual native confirmation requested twice",
    );
    wc.debugger.detach();
    clearTimeout(watchdog);
    app.exit(0);
  } catch (e) {
    console.error(
      e?.message || "failed",
      await ev(
        '({dialogs:[...document.querySelectorAll("dialog[open]")].map(d=>d.id),focus:document.activeElement.id,selected:[...document.querySelectorAll("[aria-selected=true]")].map(x=>x.id)})',
      ).catch(() => ({})),
    );
    clearTimeout(watchdog);
    app.exit(1);
  }
});
