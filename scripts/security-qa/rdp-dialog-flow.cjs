"use strict";
// Operator UI exercised via real renderer controls. NEVER import this into the app.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = JSON.stringify;
const standardChecks = [
  "empty book",
  "create cancel",
  "create named account",
  "find and clear",
  "edit metadata without secret",
  "rename identity requires password",
  "nested cancel preserves RDP draft",
  "select by keyboard no plaintext",
  "switch host clears selection",
  "explicit session-only save",
  "separate bookmark and account names",
  "advanced values after reload",
  "existing profile password preserved",
  "promote without revealing",
  "delete cancel then remove",
  "independent session copy",
  "do not store password",
  "card sign-in independent of forwarding",
  "card PIN cannot be saved",
  "no unrequested connection",
  "English labels",
  "narrow screen",
  "dark theme",
  "stale sign-in target rejected",
  "secrets absent from metadata and disk",
];
const consentChecks = [
  "cancel destination confirmation",
  "accept exact destination",
];
async function runDialogFlow(d) {
  const j = d.eval,
    checks = [],
    capture = d.capture || (() => {}),
    secret = crypto.randomBytes(20).toString("hex"),
    user = "LAB\\operator",
    label = "Дежурный администратор";
  let stage = "start";
  const mark = (n) => {
    assert(!checks.includes(n), n);
    checks.push(n);
    stage = n;
  };
  async function wait(f, msg) {
    for (let i = 0; i < 160; i++) {
      if (await f().catch(() => false)) return;
      await pause(35);
    }
    throw Error(stage + ": " + msg);
  }
  const shown = (s) =>
      j(`!!document.querySelector(${q(s)})?.getClientRects().length`),
    value = (s) => j(`document.querySelector(${q(s)})?.value`),
    enabled = (s) => j(`document.querySelector(${q(s)})?.disabled===false`);
  const click = async (s) => {
    await wait(() => shown(s), "missing " + s);
    await wait(
      () =>
        enabled(s).then(
          (ok) => ok || j(`!('disabled' in document.querySelector(${q(s)}))`),
        ),
      "disabled " + s,
    );
    await d.click(s);
  };
  async function set(s, v) {
    await wait(() => shown(s), "missing input " + s);
    await j(
      `(()=>{const e=document.querySelector(${q(s)});if(e.disabled||e.readOnly)throw Error('field unavailable');const k=e.tagName==='SELECT';Object.getOwnPropertyDescriptor(k?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${q(v)});e.dispatchEvent(new Event(k?'change':'input',{bubbles:true}));return true})()`,
    );
  }
  const records = () => j("window.portico.accounts.list()"),
    sessions = () => j("window.portico.profiles.list().then(r=>r.sessions)"),
    saved = async (name) => (await sessions()).find((i) => i.name === name),
    getAccount = async (name) => (await records()).find((i) => i.name === name);
  async function close(s) {
    await d.key("Escape");
    await wait(() => shown(s).then((x) => !x), "did not close " + s);
  }
  async function newRdp() {
    await click("#new-session");
    await click("#protocol-rdp");
    await wait(() => shown("#rdp-editor[open]"), "RDP not open");
    assert.equal(await j("document.activeElement.id"), "rdp-host");
    assert.equal(await value("#rdp-port"), "3389");
  }
  async function nameDraft(name) {
    await click("#rdp-tab-bookmark");
    await set("#connection-name", name);
    await click("#rdp-tab-login");
  }
  async function save() {
    await click("#rdp-save");
    await wait(() => shown("#rdp-editor").then((x) => !x), "RDP save failed");
  }
  async function editSession(id) {
    const row = `[data-node-key="session:${id}"]`;
    await wait(() => shown(row), "missing tree row");
    await j(
      `document.querySelector(${q(row)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:90,clientY:160}));true`,
    );
    await wait(() => shown("[role=menu]"), "no context menu");
    await j(
      `(()=>{const b=[...document.querySelectorAll('[role=menuitem]')].find(b=>['Изменить','Редактировать','Edit'].includes(b.textContent.trim()));if(!b)throw Error('missing edit');b.click();return true})()`,
    );
    await wait(() => shown("#rdp-editor"), "editor did not open");
  }
  async function layout(id, small = false) {
    const v = await j(
      `(()=>{const d=document.getElementById(${q(id)}),r=d.getBoundingClientRect(),f=d.querySelector('.pc-footer').getBoundingClientRect(),body=d.querySelector('.pc-body');return {within:r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,footer:f.height>0&&f.bottom<=r.bottom+1&&f.top>=r.top,body:body.clientWidth+2>=body.scrollWidth,w:innerWidth,h:innerHeight}})()`,
    );
    assert(v.within && v.footer && v.body, JSON.stringify(v));
    if (small) assert(v.w <= 480 && v.h <= 560, JSON.stringify(v));
    return v;
  }
  await wait(() => shown("#account-book"), "missing home");
  await wait(
    async () => Array.isArray(await records()),
    "vault not initialized",
  );
  assert.equal((await sessions()).length, 0);
  assert.equal((await records()).length, 0);
  await click("#account-book");
  await wait(() => enabled("#acct-new"), "load empty book");
  assert(!(await shown("#acct-pass")));
  assert(!(await enabled("#acct-delete")));
  assert(
    await j(
      'document.querySelector(".pc-empty").innerText.includes("Пока нет")',
    ),
  );
  mark("empty book");
  await click("#acct-new");
  await set("#acct-name", "Черновик");
  await close("#account-action");
  assert.equal((await records()).length, 0);
  mark("create cancel");
  await click("#acct-new");
  await set("#acct-name", label);
  await set("#acct-user", user);
  await capture("03-new-account", "#account-action");
  await set("#acct-pass", secret);
  await click("#acct-commit");
  await wait(async () => !!(await getAccount(label)), "account not saved");
  await wait(() => shown("#account-action").then((x) => !x), "create remains");
  const initial = await getAccount(label);
  assert.deepEqual(Object.keys(initial).sort(), ["id", "name", "username"]);
  mark("create named account");
  await set("#acct-search", "absent");
  assert(
    await j('document.querySelector(".pc-empty").innerText.includes("Ничего")'),
  );
  await set("#acct-search", "operator");
  assert(await shown("#acct-row-" + initial.id));
  await set("#acct-search", "");
  mark("find and clear");
  await click("#acct-row-" + initial.id);
  await click("#acct-edit");
  assert.equal(await value("#acct-pass"), "");
  await set("#acct-user", "LAB\\other");
  assert(!(await enabled("#acct-commit")));
  mark("rename identity requires password");
  await set("#acct-user", user);
  await set("#acct-name", label + " · Windows");
  await click("#acct-commit");
  await wait(
    async () => !!(await getAccount(label + " · Windows")),
    "rename failed",
  );
  mark("edit metadata without secret");
  await wait(() => shown("#account-action").then((x) => !x), "still editing");
  await layout("account-manager");
  await capture("02-account-book", "#account-manager");
  await click("#acct-close");
  await newRdp();
  await set("#rdp-host", "127.0.0.1");
  await set("#connection-user", "demo");
  await set("#rdp-port", "3390");
  await nameDraft("Тестовый рабочий стол");
  await click("#manage-session-accounts");
  await click("#acct-new");
  await set("#acct-name", "Отмена");
  await close("#account-action");
  assert(await shown("#account-manager"));
  await close("#account-manager");
  assert.equal(await value("#rdp-host"), "127.0.0.1");
  assert.equal(await value("#connection-user"), "demo");
  assert.equal(await value("#rdp-port"), "3390");
  assert.equal(await j("document.activeElement.id"), "manage-session-accounts");
  mark("nested cancel preserves RDP draft");
  await click("#manage-session-accounts");
  await click("#acct-row-" + initial.id);
  await d.key("Enter");
  await wait(
    () => shown("#account-manager").then((x) => !x),
    "keyboard selection",
  );
  assert.equal(await value("#connection-user"), user);
  assert(!(await shown("#session-password")));
  assert.equal(await value("#session-account"), "acct:" + initial.id);
  assert(await j('document.querySelector("#connection-user").readOnly'));
  mark("select by keyboard no plaintext");
  await capture("01-rdp-connection", "#rdp-editor");
  await layout("rdp-editor");
  if (d.consent) {
    d.consent.expect(
      initial.name + " · Windows",
      user,
      "127.0.0.1",
      3390,
      false,
    );
    await click("#rdp-save");
    await wait(
      () => shown("#rdp-editor [role=alert]"),
      "no cancellation feedback",
    );
    assert.equal((await sessions()).length, 0);
    assert(await shown("#rdp-editor"));
    d.consent.verify();
    mark("cancel destination confirmation");
    d.consent.expect(
      initial.name + " · Windows",
      user,
      "127.0.0.1",
      3390,
      true,
    );
    await save();
    d.consent.verify();
    assert((await saved("Тестовый рабочий стол")).cfg.hasPassword);
    mark("accept exact destination");
    await newRdp();
    await set("#rdp-host", "127.0.0.1");
    await set("#session-account", "acct:" + initial.id);
  }
  await set("#rdp-host", "localhost");
  assert.equal(await value("#session-account"), "manual");
  assert.equal(await value("#rdp-storage"), "ask");
  assert(!(await shown("#session-password")));
  mark("switch host clears selection");
  await set("#rdp-host", "127.0.0.1");
  await set("#connection-user", user);
  await set("#rdp-storage", "session");
  await set("#session-password", secret);
  await nameDraft("Только для сеанса");
  await save();
  let only = await saved("Только для сеанса");
  assert(only.cfg.hasPassword);
  assert.equal((await records()).length, 1);
  mark("explicit session-only save");
  await newRdp();
  await set("#rdp-host", "localhost");
  await set("#connection-user", "demo-local");
  await set("#rdp-storage", "book");
  await set("#account-alias", "Оператор резервного ПК");
  await capture("07-rdp-password-storage", "#rdp-editor");
  await set("#session-password", secret);
  await nameDraft("Резервный рабочий стол");
  await click("#rdp-tab-display");
  await set("#rdp-size", "1600x900");
  await set("#rdp-quality", "slow");
  await click("#rdp-cards");
  await click("#rdp-fit");
  await capture("04-rdp-display", "#rdp-editor");
  await save();
  assert(await getAccount("Оператор резервного ПК"));
  assert(!(await getAccount("Резервный рабочий стол")));
  mark("separate bookmark and account names");
  await d.reload();
  await wait(() => shown("#new-session"), "reload");
  await wait(
    async () => !!(await saved("Резервный рабочий стол")),
    "reloaded profile",
  );
  const advanced = await saved("Резервный рабочий стол");
  assert(
    advanced.cfg.hasPassword &&
      advanced.cfg.rdpCards &&
      !advanced.cfg.rdpCardLogin &&
      !advanced.cfg.rdpFit,
  );
  assert.equal(advanced.cfg.rdpQuality, "slow");
  assert.equal(advanced.cfg.rdpSize, "1600x900");
  mark("advanced values after reload");
  await editSession(advanced.id);
  assert.equal(await value("#session-password"), "");
  assert.equal(await value("#rdp-storage"), "session");
  await nameDraft("Резервный рабочий стол");
  await save();
  assert((await saved("Резервный рабочий стол")).cfg.hasPassword);
  mark("existing profile password preserved");
  await click("#account-book");
  await click("#book-tab-sessions");
  await click("#acct-row-" + only.id);
  await click("#acct-promote");
  assert(!(await shown("#acct-pass")));
  await set("#acct-name", "Смена");
  await click("#acct-commit");
  await wait(async () => !!(await getAccount("Смена")), "promote failed");
  mark("promote without revealing");
  await wait(() => shown("#account-action").then((x) => !x), "promote remains");
  await click("#acct-row-" + initial.id);
  await click("#acct-delete");
  assert(!(await shown("#acct-pass")));
  await close("#account-action");
  assert(await getAccount(label + " · Windows"));
  await click("#acct-delete");
  await click("#acct-commit");
  await wait(
    async () => !(await getAccount(label + " · Windows")),
    "delete did not commit",
  );
  mark("delete cancel then remove");
  assert((await saved("Только для сеанса")).cfg.hasPassword);
  if (d.consent) assert((await saved("Тестовый рабочий стол")).cfg.hasPassword);
  mark("independent session copy");
  await click("#acct-close");
  await editSession(only.id);
  await set("#rdp-storage", "ask");
  await save();
  assert(!(await saved("Только для сеанса")).cfg.hasPassword);
  assert(await getAccount("Смена"));
  mark("do not store password");
  await newRdp();
  await set("#rdp-host", "127.0.0.1");
  await set("#connection-user", "fixture");
  await set("#rdp-storage", "session");
  await set("#session-password", secret);
  await set("#session-account", "card");
  assert(!(await shown("#session-password")));
  assert(!(await shown("#rdp-storage")));
  await nameDraft("Тестовая карта");
  await click("#rdp-tab-display");
  assert.equal(await j('document.querySelector("#rdp-cards").checked'), false);
  await click("#rdp-cards");
  await save();
  const card = await saved("Тестовая карта");
  assert(card.cfg.rdpCards && card.cfg.rdpCardLogin && !card.cfg.hasPassword);
  mark("card sign-in independent of forwarding");
  assert(
    await j(
      `(async()=>{const p=${q({ ...card, id: "invalid-pin-test", cfg: { ...card.cfg, password: "synthetic-PIN" } })};try{await window.portico.profiles.save(p);return false}catch{return true}})()`,
    ),
  );
  assert(!(await sessions()).some((s) => s.id === "invalid-pin-test"));
  mark("card PIN cannot be saved");
  assert(!(await shown(".tab-close")));
  mark("no unrequested connection");
  await click("#ui-language");
  await newRdp();
  assert(
    await j(
      'document.querySelector("#rdp-editor-title").textContent==="New RDP session"',
    ),
  );
  await close("#rdp-editor");
  await click("#ui-language");
  mark("English labels");
  await click("#theme-toggle");
  await newRdp();
  await d.size(460, 510);
  await layout("rdp-editor", true);
  await click("#rdp-tab-display");
  await layout("rdp-editor", true);
  await click("#rdp-tab-bookmark");
  await layout("rdp-editor", true);
  await click("#rdp-tab-login");
  await d.size(1050, 755);
  assert.equal(await j("document.documentElement.dataset.theme"), "dark");
  await capture("05-rdp-dark", "#rdp-editor");
  await click("#manage-session-accounts");
  await d.size(460, 510);
  await layout("account-manager", true);
  await capture("06-book-narrow-dark", "#account-manager");
  await close("#account-manager");
  await close("#rdp-editor");
  await d.size(null, null);
  mark("narrow screen");
  mark("dark theme");
  // Only local synthetic metadata. A stale sign-in UI must fail before the transport spawns or uses the secret.
  const stale = await j(
    `(async()=>{try{await window.portico.rdp.start('qa-stale-operator-target',${q(only.id)},'fixture-once-value',{scope:'session'},${q({ host: "other.invalid", port: only.cfg.port, username: only.cfg.username, card: false })});return false}catch(e){return String(e).includes('Параметры входа изменились')}})()`,
  );
  assert(stale);
  assert(!(await saved("Только для сеанса")).cfg.hasPassword);
  mark("stale sign-in target rejected");
  const result = JSON.stringify([await records(), await sessions()]);
  assert(!result.includes(secret));
  assert(!d.readProfile().includes(secret));
  assert(
    await j(
      '(()=>{const a=Object.keys(window.portico.accounts);return a.every(k=>["list","create","edit","remove","promote"].includes(k))})()',
    ),
  );
  mark("secrets absent from metadata and disk");
  assert.deepEqual(
    [...checks].sort(),
    [...standardChecks, ...(d.consent ? consentChecks : [])].sort(),
  );
  return {
    passed: true,
    checks,
    profileCount: (await sessions()).length,
    accountCount: (await records()).length,
  };
}
module.exports = { runDialogFlow, standardChecks, consentChecks };
