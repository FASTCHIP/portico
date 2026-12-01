"use strict";
// QA-only CDP pointer. getClientRects alone can also be true behind a modal or outside a scroller.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async function click(ev, rpc, selector) {
  const q = JSON.stringify(selector);
  await ev(
    `(()=>{const b=document.querySelector(${q});if(!b)return false;b.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});return true})()`,
  );
  const watch = `(()=>{const b=document.querySelector(${q});if(!b||b.disabled)return null;const r=b.getBoundingClientRect(),x=(Math.max(r.left,0)+Math.min(r.right,innerWidth))/2,y=(Math.max(r.top,0)+Math.min(r.bottom,innerHeight))/2;return b.contains(document.elementFromPoint(x,y))?{x,y}:null})()`;
  let last = null,
    point = null;
  for (let i = 0; i < 120; i++) {
    const p = await ev(watch);
    if (
      p &&
      last &&
      Math.abs(p.x - last.x) < 0.25 &&
      Math.abs(p.y - last.y) < 0.25
    ) {
      point = p;
      break;
    }
    last = p;
    await pause(25);
  }
  if (!point) throw Error("Pointer cannot reach " + selector);
  // Detect an unexpected hit immediately; never retry a potentially destructive click.
  await ev(
    `(()=>{const el=document.querySelector(${q});window.__pcQaClick=false;const tag=e=>{window.__pcQaClick=e.isTrusted&&e.composedPath().includes(el)};document.addEventListener('click',tag,{capture:true,once:true});return true})()`,
  );
  const mouse=async(params)=>{try{await rpc("Input.dispatchMouseEvent",params)}catch(e){throw Error(params.type+': '+e.message)}};
  await mouse({ type: "mouseMoved", ...point });
  await mouse({
    type: "mousePressed",
    button: "left",
    buttons: 1,
    clickCount: 1,
    ...point,
  });
  await mouse({
    type: "mouseReleased",
    button: "left",
    buttons: 0,
    clickCount: 1,
    ...point,
  });
  if (!(await ev("window.__pcQaClick===true")))
    throw Error("Pointer hit a different control: " + selector);
};
