'use strict';
// Verify an ALREADY vetted, extracted Windows archive. No production hooks, Python packages, logins or external endpoints.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{pathToFileURL}=require('node:url');
const {createIsolation,prepareChildEnv,samePath}=require('./isolation.cjs'),{freshRun}=require('./report-check.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function openSocket(url){
  const s=new WebSocket(url), pending=new Map();let id=0;
  function settle(key,fn,v){const req=pending.get(key);if(req){pending.delete(key);clearTimeout(req.timeout);req[fn](v);}}
  s.addEventListener('message',e=>{const m=JSON.parse(e.data);if(!('id' in m))return;
    if(m.error)settle(m.id,'reject',Error(m.error.message));else settle(m.id,'resolve',m.result);});
  s.addEventListener('close',()=>{for(const n of pending.keys())settle(n,'reject',Error('CDP closed'));});
  await new Promise((resolve,reject)=>{const t=setTimeout(()=>{s.close();reject(Error('CDP open timeout'));},3000);s.addEventListener('open',()=>{clearTimeout(t);resolve();},{once:true});s.addEventListener('error',()=>{clearTimeout(t);reject(Error('CDP connection failed'));},{once:true});});
  return {s,rpc(method,params={}){const n=++id;return new Promise((resolve,reject)=>{const timeout=setTimeout(()=>settle(n,'reject',Error('CDP timeout '+method)),3500);pending.set(n,{timeout,resolve,reject});s.send(JSON.stringify({id:n,method,params}));});}};
}
async function main(){
  if(process.platform!=='win32'||!process.argv[2]||process.argv.length>4)throw Error('Pass a verified extracted Windows directory and optional evidence parent');
  const built=fs.realpathSync.native(path.resolve(process.argv[2])),appDir=path.join(built,'resources/app');
  const exe=path.join(built,'Portico.exe'),home=pathToFileURL(path.join(appDir,'dist/index.html')).href;
  const expected=require('../../package.json'),bundled=JSON.parse(fs.readFileSync(path.join(appDir,'package.json'),'utf8'));
  assert.equal(bundled.name,expected.name);assert.equal(bundled.buildRelease,expected.buildRelease);assert.equal(bundled.version,expected.version);
  const out=freshRun(process.argv[3] || path.resolve(__dirname,'../../artifacts/portable-smoke')),box=createIsolation();console.log('QA_RESULTS',out);
  const log=fs.openSync(path.join(out,'portable-process.log'),'wx');let child, page, browser, exited, failure;
  async function waitFor(fn,label,ms=10000){const deadline=Date.now()+ms;while(Date.now()<deadline){if(failure||child.exitCode!==null||child.signalCode)throw Error('Application exited before '+label);const value=await fn();if(value)return value;await pause(50);}throw Error('Timeout: '+label);}
  function localWs(raw,port,prefix){const url=new URL(raw);assert.equal(url.protocol,'ws:');assert.equal(url.hostname,'127.0.0.1');assert.equal(Number(url.port),port);assert(url.pathname.startsWith(prefix)&&!url.username&&!url.password&&!url.search&&!url.hash);return url.href;}
  try{
    child=spawn(exe,[`--user-data-dir=${box.profile}`,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--no-first-run','--disable-background-networking'],{cwd:built,env:prepareChildEnv(box),stdio:['ignore',log,log],windowsHide:true});child.once('error',e=>{failure=e;});exited=new Promise(r=>child.once('close',(code,signal)=>r({code,signal})));
    const file=path.join(box.profile,'DevToolsActivePort'),p=await waitFor(()=>{if(!fs.existsSync(file))return;const t=fs.readFileSync(file,'utf8').trim().split(/\r?\n/);if(t.length===2)return t;},'isolated endpoint');
    const port=Number(p[0]);assert(Number.isInteger(port)&&port>1024&&port<=65535);assert.match(p[1],/^\/devtools\/browser\/[\da-f-]+$/i);const base=`http://127.0.0.1:${port}`;
    async function get(route){const r=await fetch(base+route,{redirect:'error',signal:AbortSignal.timeout(1500)});if(!r.ok)throw Error('CDP HTTP '+r.status);return await r.json();}
    const info=await get('/json/version');const control=localWs(info.webSocketDebuggerUrl,port,'/devtools/browser/');assert.equal(new URL(control).pathname,p[1]);
    const t=await waitFor(async()=>(await get('/json/list')).find(x=>x.type==='page'&&x.url.toLowerCase()===home.toLowerCase()),'packaged renderer');
    page=await openSocket(localWs(t.webSocketDebuggerUrl,port,'/devtools/page/'));browser=await openSocket(control);
    // Foreground only this disposable window; hidden Electron surfaces may not ack real input.
    await page.rpc('Page.bringToFront');await page.rpc('Emulation.setFocusEmulationEnabled',{enabled:true});
    async function ev(expression){const x=await page.rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(x.exceptionDetails)throw Error('Packaged renderer evaluation failed');return x.result.value;}
    await waitFor(()=>ev('!!window.portico && !!document.querySelector("#preferences")'),'Portico home');
    const app=await ev('window.portico.appInfo()');assert(samePath(app.homedir,box.home),'Application is using the operator home');
    assert.equal(await ev('(async()=> (await window.portico.profiles.list()).sessions.length)()'),0);
    const about=await ev('(async()=>{const r=await window.portico.about.info();return {version:r.version,author:r.author,notices:r.items.length}})()');
    assert.equal(about.version,`${expected.version}-${expected.buildRelease}`);assert.equal(about.author,expected.author);
    assert.equal(about.notices,JSON.parse(fs.readFileSync(path.join(appDir,'dist/third-party.json'))).length);
    assert(await ev('typeof require==="undefined" && typeof process==="undefined"'));
    await ev('document.querySelector("#preferences").click();true');await waitFor(()=>ev('!!document.querySelector("dialog[open] #pref-size")'),'preferences dialog');
    await ev('(()=>{const e=document.querySelector("#pref-size");e.value="18";e.dispatchEvent(new Event("change",{bubbles:true}));document.querySelector("#pref-save").click();return true})()');
    await waitFor(()=>ev('JSON.parse(localStorage.getItem("portico.preferences")||"{}").size===18'),'preference saved');
    await page.rpc('Page.reload');await waitFor(async()=>{try{return await ev('!!document.querySelector("#preferences") && JSON.parse(localStorage.getItem("portico.preferences")||"{}").size===18');}catch{return false;}},'persisted preference');
    await ev('document.querySelector("#preferences").click();true');await waitFor(()=>ev('document.querySelector("dialog[open] #pref-size")?.value==="18"'),'visible persisted value');
    assert(await ev('(async()=>{try{await window.portico.profiles.export(true);return false}catch{return true}})()'));
    assert(fs.statSync(path.join(box.profile,'profiles-v1.json')).isFile());assert(fs.statSync(path.join(box.profile,'Local Storage','leveldb')).isDirectory());
    await ev('document.querySelector("#pref-save").click();true');await waitFor(()=>ev('!document.querySelector("dialog[open] #pref-size")'),'closed preferences');
    const rpc=(method,params={})=>page.rpc(method,params);
    const ui=await require('./rdp-dialog-flow.cjs').runDialogFlow({eval:ev,readProfile:()=>fs.readFileSync(path.join(box.profile,'profiles-v1.json'),'utf8'),
      click:async selector=>{try{await require('./dialog-pointer.cjs')(ev,rpc,selector)}catch(e){throw Error(selector+': '+e.message)}},
      key:async key=>{const vk={Enter:13,Escape:27}[key];await rpc('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:vk});await rpc('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:vk})},
      size:async(width,height)=>{if(width)await rpc('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});else await rpc('Emulation.clearDeviceMetricsOverride');await ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')},
      reload:async()=>{const tag='__porticoPortableReloadMarker';await ev(`window[${JSON.stringify(tag)}]=true;true`);await rpc('Page.reload');await waitFor(async()=>{try{return await ev(`!window[${JSON.stringify(tag)}] && !!document.querySelector('#new-session')`)}catch{return false}},'fresh document')},
      capture:async(name,selector)=>{const clip=await ev(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();const x=Math.max(0,Math.floor(r.left)-4),y=Math.max(0,Math.floor(r.top)-4);return {x,y,width:Math.min(innerWidth-x,Math.ceil(r.right)-x+4),height:Math.min(innerHeight-y,Math.ceil(r.bottom)-y+4),scale:1}})()`);const image=Buffer.from((await rpc('Page.captureScreenshot',{format:'png',clip})).data,'base64');assert(image.length>1700);fs.writeFileSync(path.join(out,name+'.png'),image,{flag:'wx'})}});
    assert(ui.passed);fs.writeFileSync(path.join(out,'portable-dialogs.json'),JSON.stringify(ui,null,2),{flag:'wx'});
    const sshStatus=await require('./ssh-status-portable.cjs')({ev,rpc,waitFor,profile:box.profile,out});
    page.s.close();await browser.rpc('Browser.close').catch(()=>{});const exit=await Promise.race([exited,pause(5000).then(()=>null)]);assert(exit&&exit.code===0,'unmodified application did not exit normally');
    const result={ordinaryPortableExe:true,about,sshStatus,dialogChecks:ui.checks,emptyInitialProfile:true,isolatedHome:true,chromiumStorageInProfile:true,preferenceSurvivedReload:true,rendererIsolated:true,legacySecretExportDenied:true,exitCode:exit.code};fs.writeFileSync(path.join(out,'portable-smoke.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log('PORTABLE_SMOKE_PASS',about.version,about.notices);
  }finally{
    if(page)page.s.close();if(browser)browser.s.close();if(child&&!failure&&child.exitCode===null&&!child.signalCode){child.kill();await Promise.race([exited,pause(4000)]);}fs.closeSync(log);
  }
}
module.exports={openSocket};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
