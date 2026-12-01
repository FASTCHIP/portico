"use strict";
// Runs only inside the authenticated bitmap fixture, never a user account or a remote Windows host.
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
module.exports = async function diagnostics(wc, out) {
  const j = (x) => wc.executeJavaScript(x),
    rpc = (m, p) => wc.debugger.sendCommand(m, p),
    check = [],
    record = (x) => check.push(x);
  const wait = async (f, s) => {
    for (let i = 0; i < 80; i++) {
      if (await f()) return;
      await new Promise((r) => setTimeout(r, 35));
    }
    throw Error("diagnostics: " + s);
  };
  const box = () =>
    j(
      `(()=>{const r=s=>{const a=document.querySelector(s).getBoundingClientRect();return [a.x,a.y,a.width,a.height]};return {canvas:r('.rdp-view canvas'),view:r('.rdp-view'),root:r('.rdp-workspace')}})()`,
    );
  const click = (s) => require("./dialog-pointer.cjs")(j, rpc, s);
  const open = async () => {
    await click("[data-rdp-diagnostics]");
    await wait(() => j(`!!document.querySelector('.rdp-inspector')`), "open");
  };
  const hidden = () =>
    wait(() => j(`!document.querySelector('.rdp-inspector')`), "closed");
  const active = () =>
    j(`document.activeElement===document.querySelector('.rdp-view canvas')`);
  const shot = async (name) => {
    const clip = await j(
      `(()=>{const b=document.querySelector('.rdp-workspace').getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,scale:1}})()`,
    );
    const r = await rpc("Page.captureScreenshot", { format: "png", clip });
    const b = Buffer.from(r.data, "base64");
    assert(b.length > 1400);
    fs.writeFileSync(path.join(out, name + ".png"), b, { flag: "wx" });
  };
  const esc = async () => {
    for (const type of ["rawKeyDown", "keyUp"])
      await rpc("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
  };
  assert(
    await j(
      `document.querySelector('[data-rdp-diagnostics]').getAttribute('aria-expanded')==='false'&&!document.querySelector('.rdp-inspector')`,
    ),
  );
  record("closed by default");
  const initial = await box();
  const height = await j(
    `document.querySelector('.rdp-tools').getBoundingClientRect().height`,
  );
  assert(height <= 32 && height > 0);
  record("single compact toolbar");
  await j(`document.documentElement.dataset.theme='dark';true`);
  await shot("01-rdp-desktop");
  await open();
  assert.deepEqual(await box(), initial);
  record("panel does not move or resize desktop");
  assert(
    await j(
      `document.activeElement.matches('.rdp-dismiss') && !document.querySelector('[data-reason]')`,
    ),
  );
  record("opens without querying Windows");
  await wait(
    () =>
      j(
        `(() => {const v=[...document.querySelectorAll('.rdp-values dd')];return v.length===5 && v[1].textContent.includes('КиБ/с')&&v[2].textContent.includes('КиБ/с')})()`,
      ),
    "live FreeRDP stats independent of host poll",
  );
  record("actual FreeRDP traffic independent of WinRM");
  await click("[data-rdp-refresh]");
  await wait(
    () => j(`!!document.querySelector('[data-reason=loopback]')`),
    "precise local-only refusal",
  );
  assert(
    await j(
      `!document.querySelector('.rdp-inspector').textContent.includes('rdp:metrics')`,
    ),
  );
  record("manual query explains loopback and has no raw IPC error");
  await shot("02-rdp-diagnostics");
  await click("#ui-language");
  assert(
    await j(
      `document.querySelector('.rdp-dismiss').textContent==='Hide'&&document.querySelector('[data-reason=loopback]').textContent.includes('client PC')&&!document.querySelector('.rdp-inspector').textContent.includes('Удалённая')`,
    ),
  );
  await click("#ui-language");
  record("language switch localizes panel and its active reason");
  await click(".rdp-dismiss");
  await hidden();
  assert(await active());
  assert.deepEqual(await box(), initial);
  record("Hide restores canvas focus and geometry");
  await open();
  await esc();
  await hidden();
  assert(await active());
  record("Escape dismissed locally");
  await open();
  await click("[data-rdp-diagnostics]");
  await hidden();
  record("same toggle closes");
  await open();
  const pt = await j(
    `(()=>{const r=document.querySelector('.rdp-diag-outside').getBoundingClientRect(),x=r.left+3,y=r.top+r.height/2;if(!document.elementFromPoint(x,y)?.matches('.rdp-diag-outside'))throw Error('no dismissal surface');return {x,y}})()`,
  );
  await rpc("Input.dispatchMouseEvent", {
    ...pt,
    type: "mousePressed",
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await rpc("Input.dispatchMouseEvent", {
    ...pt,
    type: "mouseReleased",
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await hidden();
  record("outside click dismisses");
  await click("[data-rdp-hide-tools]");
  const clean = await box();
  assert(
    Math.abs(clean.view[3] - initial.view[3] - height) < 0.01,
    "hidden toolbar returns entire row",
  );
  assert(Math.abs(clean.view[1] - initial.root[1]) < 0.01, "no reserved row");
  assert(
    await j(
      `!document.querySelector('.rdp-tools') && !!document.querySelector('[data-rdp-show-tools]')`,
    ),
  );
  record("hidden toolbar reserves zero rows");
  await shot("03-rdp-no-toolbar");
  await click("[data-rdp-show-tools]");
  assert.deepEqual(await box(), initial);
  record("toolbar restored without reconnect");
  await rpc("Emulation.setDeviceMetricsOverride", {
    width: 690,
    height: 500,
    deviceScaleFactor: 1,
    mobile: false,
  });
  try {
    await open();
    assert(
      await j(
        `(()=>{const p=document.querySelector('.rdp-inspector').getBoundingClientRect(),r=document.querySelector('.rdp-workspace').getBoundingClientRect(),b=document.querySelector('.rdp-dismiss').getBoundingClientRect();return p.width<=354&&p.left>=r.left&&p.right<=r.right&&p.bottom<=r.bottom&&b.bottom<=p.bottom&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2).closest('.rdp-dismiss')!==null})()`,
      ),
    );
    await click(".rdp-dismiss");
    await hidden();
    record("narrow window keeps close action visible");
  } finally {
    await rpc("Emulation.clearDeviceMetricsOverride");
  }
  await click("[data-rdp-hide-tools]");
  assert(await j(`localStorage.getItem('portico.rdp.hideToolbar')==='1'`));
  record("hide preference saved");
  const result = {
    checks: check,
    toolbarCssPixels: height,
    hiddenToolbarCssPixels: clean.view[1] - initial.root[1],
    sameCanvasRect: true,
    loopbackOnly: true,
  };
  fs.writeFileSync(
    path.join(out, "rdp-diagnostics-ui.json"),
    JSON.stringify(result, null, 2),
    { flag: "wx" },
  );
  return result;
};
