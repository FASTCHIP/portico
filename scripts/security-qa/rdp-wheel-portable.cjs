'use strict';
// Ordinary packaged EXE, private profile, pinned cert supplied out of band by our local fixture.
const fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict'),crypto=require('node:crypto');
const {spawn}=require('node:child_process'),{pathToFileURL}=require('node:url');
const {createIsolation,prepareChildEnv,samePath}=require('./isolation.cjs'),{openSocket}=require('./portable-smoke.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const [directory,output,mode]=process.argv.slice(2);A(['fixed','baseline18'].includes(mode));
 const run=fs.realpathSync.native(directory),exe=path.join(run,'Portico.exe'),box=createIsolation(),out=fs.realpathSync.native(output),vs=JSON.parse(fs.readFileSync(path.join(run,'resources/app/package.json'),'utf8'));
 const b=Buffer.alloc(1025);let n=0,k;while(n<b.length&&(k=fs.readSync(0,b,n,b.length-n,null))>0)n+=k;A(n>0&&n<1025);const cfg=JSON.parse(b.toString('utf8',0,n));b.fill(0);
 A.equal(cfg.host,'127.0.0.1');A.equal(cfg.user,'fixture');A(Number.isInteger(cfg.port)&&cfg.port>1024&&cfg.port<65536);A(/^[0-9a-f]{40}$/.test(cfg.password));A(/^[0-9a-f]{64}$/.test(cfg.certSha256));
 if(mode==='baseline18')A.equal(vs.buildRelease,'18.ru.preview');
 const certDir=path.join(box.profile,'rdp-certificates');fs.mkdirSync(certDir,{recursive:true});fs.writeFileSync(path.join(certDir,crypto.createHash('sha256').update(JSON.stringify([cfg.host,cfg.port])).digest('hex')),cfg.certSha256.match(/../g).join(':').toUpperCase(),{flag:'wx'});
 const report={mode,ordinaryExe:true,version:vs.version+'-'+vs.buildRelease,events:[],samples:[],expected:[],sessions:0};let child,page,browser,exit,issue,exitPromise;
 const appLog=fs.openSync(path.join(out,'app.log'),'wx');
 const wait=async(f,label,ms=8000)=>{const end=Date.now()+ms;while(Date.now()<end){if(issue||child?.exitCode!=null)throw Error('application exited during '+label);const v=await f();if(v)return v;await pause(45);}throw Error('timeout: '+label);};
 try{
  child=spawn(exe,[`--user-data-dir=${box.profile}`,'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--no-first-run','--disable-background-networking'],{cwd:run,env:prepareChildEnv(box),stdio:['ignore',appLog,appLog],windowsHide:true});
  exitPromise=new Promise(r=>child.once('close',(code,signal)=>r({code,signal})));child.once('error',e=>issue=e);
  const endpoint=await wait(()=>{try{const a=fs.readFileSync(path.join(box.profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/);return a.length===2&&a}catch{return false}},'private DevTools port');const port=Number(endpoint[0]);A(Number.isInteger(port)&&port>1024&&port<65536);A(/^\/devtools\/browser\/[0-9a-f-]+$/i.test(endpoint[1]));
  const get=async p=>{const r=await fetch('http://127.0.0.1:'+port+p,{redirect:'error',signal:AbortSignal.timeout(2000)});A(r.ok);return r.json()};
  const socket=(url,prefix)=>{const u=new URL(url);A.equal(u.origin,'ws://127.0.0.1:'+port);A(!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.startsWith(prefix));return openSocket(u.href)};
  const info=await get('/json/version');A.equal(new URL(info.webSocketDebuggerUrl).pathname,endpoint[1]);browser=await socket(info.webSocketDebuggerUrl,'/devtools/browser/');
  const wanted=pathToFileURL(path.join(run,'resources/app/dist/index.html')).href.toLowerCase();const target=await wait(async()=>(await get('/json/list')).find(x=>x.type==='page'&&x.url.toLowerCase()===wanted),'issued renderer');page=await socket(target.webSocketDebuggerUrl,'/devtools/page/');
  const rpc=(m,p)=>page.rpc(m,p),ev=async expression=>{const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('fixture DOM evaluation failed');return r.result.value;};
  await rpc('Page.bringToFront');await rpc('Emulation.setFocusEmulationEnabled',{enabled:true});await wait(()=>ev('!!window.portico && !!document.querySelector("#preferences")'),'home');
  A(samePath((await ev('window.portico.appInfo()')).homedir,box.home));A.equal(await ev('(async()=>(await window.portico.profiles.list()).sessions.length)()'),0);
  const profile={id:'wheel-loopback',name:'Wheel QA',protocol:'rdp',cfg:{host:cfg.host,port:cfg.port,username:'fixture',auth:'password',password:cfg.password,rdpSize:'1024x768'}};
  await ev('window.portico.profiles.save('+JSON.stringify(profile)+').then(()=>true)');delete cfg.password;delete profile.cfg.password;await rpc('Page.reload');await wait(async()=>{try{return await ev('!!document.querySelector(".home-session")')}catch{return false}},'isolated bookmark');
  const pixel=()=>ev(`(()=>{const c=document.querySelector('.rdp-view canvas');if(!c||!c.getClientRects().length||c.width!==1024||c.height!==768)return null;return [...c.getContext('2d').getImageData(0,0,1,1).data].slice(0,3)})()`);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);const first=[153,85,51];let row=13,col=8;
  const connect=async()=>{await ev(`document.querySelector('.home-session').click();true`);try{await wait(async()=>same(await pixel(),first),'NLA grid frame')}catch(err){const state=await ev(`(()=>{const s=document.querySelector('.rdp-start-status'),v=document.querySelector('.rdp-view'),c=v?.querySelector('canvas');return {status:s?.textContent?.slice(0,200),live:v?.dataset.live,frame:c?[c.width,c.height]:null}})()`);report.connectState={...state,pixel:await pixel()};throw err;}report.sessions++;row=13;col=8;};
  const disconnect=async()=>{await ev(`document.querySelector('.tab-close').click();true`);await wait(()=>ev(`!document.querySelector('.rdp-view canvas')`),'closed fixture tab');};
  await connect();report.samples.push(await pixel());
  await ev(`window.__wheelProbe=[];document.addEventListener('wheel',e=>{const c=document.querySelector('.rdp-view canvas'),r=c?.getBoundingClientRect();const q={target:e.target===c?'canvas':e.target.closest('.rdp-inspector')?'diagnostics':e.target.closest('.rdp-tools')?'toolbar':'other',trusted:e.isTrusted,legacy:[e.wheelDeltaX,e.wheelDeltaY],delta:[e.deltaX,e.deltaY],remote:r&&r.width?[Math.floor((e.clientX-r.left)*1024/r.width),Math.floor((e.clientY-r.top)*768/r.height)]:null};window.__wheelProbe.push({e,q});},{passive:true,capture:true});true`);
  const point=async(selector,fx,fy)=>ev(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),v=el.closest('.rdp-view')?.getBoundingClientRect()||r;const left=Math.max(0,r.left,v.left),right=Math.min(innerWidth,r.right,v.right),top=Math.max(0,r.top,v.top),bot=Math.min(innerHeight,r.bottom,v.bottom);const x=Math.round(left+(right-left)*${fx}),y=Math.round(top+(bot-top)*${fy});if(!el.contains(document.elementFromPoint(x,y)))throw Error('point not on target');return {x,y}})()`);
  const offsets=()=>ev(`(()=>{const e=document.querySelector('.rdp-view');return [e.scrollLeft,e.scrollTop,window.scrollX,window.scrollY]})()`);
  const wheel=async(label,selector,dx,dy,target,actions=[],fx=.39,fy=.37)=>{
   const pt=await point(selector,fx,fy),before=await offsets(),i=await ev('window.__wheelProbe.length');
   // The second event changes location with no preparatory move: the server must target the new point.
   if(label!=='fit-up')await rpc('Input.dispatchMouseEvent',{type:'mouseMoved',...pt,buttons:0});
   await rpc('Input.dispatchMouseEvent',{type:'mouseWheel',...pt,deltaX:dx,deltaY:dy});
   await wait(()=>ev(`window.__wheelProbe.length>${i}`),'DOM '+label);const e=await ev(`(()=>{const v=window.__wheelProbe[${i}];return {...v.q,prevented:v.e.defaultPrevented}})()`);
   A.equal(e.target,target,label);A.equal(e.trusted,true,label);report.events.push({label,...e});
   if(mode==='fixed'){
    A.equal(e.prevented,target==='canvas',label+': prevent only over remote desktop');
    const beforePixel=[140+row,77+col,51];
    for(const delta of actions){if(delta==='down')row++;if(delta==='up')row--;if(delta==='right')col++;if(delta==='left')col--;report.expected.push({label,delta,point:e.remote,row,col});}
    if(actions.length){await wait(async()=>same(await pixel(),[140+row,77+col,51]),label+' returned painted remote rows/columns');}
    else{await pause(150);A.deepEqual(await pixel(),beforePixel,label+': no remote scroll');}
    A.deepEqual(await offsets(),before,label+': local viewport moved');
   }else{await pause(250);A.deepEqual(await pixel(),first);A.equal(e.prevented,false);}
   report.samples.push(await pixel());
  };
  const canvas='.rdp-view canvas';await wheel('fit-down',canvas,0,100,'canvas',['down']);await wheel('fit-up',canvas,0,-100,'canvas',['up'],.61,.46);
  if(mode==='fixed'){
   await wheel('several',canvas,0,300,'canvas',['down','down','down']);
   await wheel('precise-a',canvas,0,-25,'canvas');await wheel('precise-b',canvas,0,-75,'canvas',['up']);
   await wheel('tilt-right',canvas,100,0,'canvas',['right']);await wheel('tilt-left',canvas,-100,0,'canvas',['left']);
   const click=s=>require('./dialog-pointer.cjs')(ev,rpc,s);await click('[data-rdp-scale]');
   A(await ev(`(()=>{const v=document.querySelector('.rdp-view'),c=v.querySelector('canvas').getBoundingClientRect();return Math.abs(c.width-1024)<0.1&&v.scrollHeight>v.clientHeight+30})()`),'1:1 must have genuinely scrollable local viewport');
   await ev(`document.querySelector('.rdp-view').scrollTop=21;true`);await wheel('native-down',canvas,0,100,'canvas',['down'],.31,.53);await wheel('native-up',canvas,0,-100,'canvas',['up'],.45,.42);
   await click('[data-rdp-scale]');await click('[data-rdp-diagnostics]');await wheel('panel-local','.rdp-inspector',0,100,'diagnostics');await click('.rdp-dismiss');
   await wheel('toolbar-local','.rdp-tools',0,-100,'toolbar');await click('[data-rdp-hide-tools]');await wheel('hidden-toolbar',canvas,0,100,'canvas',['down']);
   await click('[data-rdp-show-tools]');await click('.rdp-tools button:nth-of-type(2)');
   // Do not grant a general Chromium permission just for the test. Record the stock behavior.
   await pause(650);const fsState=await ev(`(()=>({tag:document.fullscreenElement?.className||'',message:document.querySelector('.rdp-notice')?.textContent?.trim().slice(0,120),labels:[...document.querySelectorAll('.rdp-tools button')].map(e=>[e.title,e.getAttribute('aria-pressed')])}))()`);report.fullscreen=fsState.tag.includes('rdp-workspace')?'entered':'not-entered';report.fullscreenState=fsState;
   if(report.fullscreen==='entered'){await wheel('fullscreen-down',canvas,0,100,'canvas',['down']);await click('.rdp-tools button:nth-of-type(2)');await wait(()=>ev('!document.fullscreenElement'),'windowed');}else if(await ev(`!!document.querySelector('.rdp-notice button')`)){await click('.rdp-notice button');}
   // The pointer mapping is shared with clicks. Verify one actual down/up and a key round trip on the peer as well.
   const clickPt=await point(canvas,.31,.43);await ev(`document.querySelector('.rdp-view canvas').addEventListener('pointerdown',e=>{const r=e.currentTarget.getBoundingClientRect();window.__wheelClick=[Math.floor((e.clientX-r.left)*1024/r.width),Math.floor((e.clientY-r.top)*768/r.height)]},{once:true,capture:true});true`);
   for(const [type,buttons] of [['mousePressed',1],['mouseReleased',0]])await rpc('Input.dispatchMouseEvent',{type,...clickPt,button:'left',buttons,clickCount:1});
   report.checkedClick=await ev('window.__wheelClick');A(report.checkedClick.length===2);
   for(const type of ['rawKeyDown','keyUp'])await rpc('Input.dispatchKeyEvent',{type,code:'ArrowDown',key:'ArrowDown',windowsVirtualKeyCode:40});
   await pause(125);await disconnect();await connect();await wheel('new-session-first-notch',canvas,0,-100,'canvas',['up']);
  }
  await disconnect();page.s.close();await browser.rpc('Browser.close').catch(()=>{});exit=await Promise.race([exitPromise,pause(6000).then(()=>null)]);A(exit&&exit.code===0,'ordinary EXE did not exit normally');report.exitCode=exit.code;report.passed=true;
 }catch(e){report.passed=false;report.error=String(e.message).slice(0,300);throw e;}
 finally{if(page)page.s.close();if(browser)browser.s.close();if(child&&child.exitCode===null&&!child.signalCode){child.kill();await Promise.race([exitPromise,pause(4000)]);}fs.closeSync(appLog);fs.writeFileSync(path.join(out,'wheel-ui.json'),JSON.stringify(report,null,2),{flag:'wx'});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
