/* Positive, loopback-only RDP UI acceptance. Fresh QA paths BEFORE the real main is required. */
'use strict';
const {app,BrowserWindow,dialog}=require('electron');
const {profile,output}=require('./env.cjs');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
for (const prop of ['userData','sessionData']) assert.equal(path.resolve(app.getPath(prop)),path.resolve(profile));
const target=path.resolve(process.env.PORTICO_QA_APP_MAIN || path.join(__dirname,'../../dist-electron/main.js'));
require(target);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(f,label) { for(let i=0;i<240;i++){if(await f())return;await sleep(50)} throw Error(label); }
function readSetup(){const filename=fs.realpathSync(process.env.PORTICO_QA_SETUP_FILE||'');const scratch=fs.realpathSync(process.env.TMPDIR);assert(filename.startsWith(scratch+path.sep));assert.equal(path.basename(filename),'fixture-input.json');assert(fs.statSync(filename).size<=2048);const x=JSON.parse(fs.readFileSync(filename,'utf8'));fs.unlinkSync(filename);assert.equal(x.host,'127.0.0.1');assert.equal(x.user,'fixture');assert(Number.isInteger(x.port)&&x.port>1024&&x.port<65536);assert(/^[a-f0-9]{40}$/.test(x.password));assert(/^[a-f0-9]{64}$/.test(x.certSha256));return x;}
const watchdog=setTimeout(()=>{console.error('RDP UI fixture timed out');app.exit(3)},35000);
app.whenReady().then(async()=>{
 try {
  const setup=await readSetup(),win=BrowserWindow.getAllWindows()[0],wc=win.webContents,j=s=>wc.executeJavaScript(s);
  await wait(()=>j('!!document.querySelector("#account-book")').catch(()=>false),'no packaged home');
  const expected=setup.certSha256.match(/../g).join(':').toUpperCase();let prompts=0;
  dialog.showMessageBox=async(_w,opt)=>{assert.equal(opt.defaultId,0);assert.equal(opt.cancelId,0);assert.equal(opt.detail,'127.0.0.1:'+setup.port+'\nSHA-256: '+expected);prompts++;return {response:1}};
  const s={id:'r14-loopback-demo',name:'RDPQA-input',protocol:'rdp',cfg:{host:'127.0.0.1',port:setup.port,auth:'password',username:'fixture',password:setup.password,rdpSize:'1024x768'}};
  await j('window.portico.profiles.save('+JSON.stringify(s)+')');delete s.cfg.password;const store=fs.readFileSync(path.join(profile,'profiles-v1.json'),'utf8');assert(!store.includes(setup.password));delete setup.password;
  wc.reload();await wait(()=>j('!!document.querySelector(".home-session")').catch(()=>false),'missing stored RDP profile');
  const pinKey=crypto.createHash('sha256').update(JSON.stringify(['127.0.0.1',setup.port])).digest('hex');const snapshots=[];
  for (let i=0;i<2;i++){
   await j('document.querySelector(".home-session").click()');
   await wait(()=>j(`(()=>{const c=document.querySelector('canvas[tabindex="0"]');if(!c||!c.getClientRects().length||c.width!==1024||c.height!==768)return false;const p=c.getContext('2d').getImageData(0,0,1,1).data;return p[0]===153&&p[1]===85&&p[2]===51})()`).catch(()=>false),'missing rendered QA bitmap');
   const snap=await j(`(()=>{const c=document.querySelector('canvas[tabindex="0"]');c.focus();const rect=c.getBoundingClientRect();return {cursor:getComputedStyle(c).cursor,focus:document.activeElement===c,frame:[c.width,c.height],point:[Math.round(rect.left+rect.width*.25),Math.round(rect.top+rect.height*.25)]}})()`);assert.equal(snap.cursor,'default');assert(snap.focus);snapshots.push(snap);
   assert.equal(fs.readFileSync(path.join(profile,'rdp-certificates',pinKey),'utf8'),expected);assert.equal(prompts,1);
   if(i===1){assert(await j(`!document.querySelector('.rdp-tools') && !!document.querySelector('[data-rdp-show-tools]') && !document.querySelector('.rdp-inspector')`),'reconnected tab did not retain hidden toolbar');}
   if(i===0){
    wc.debugger.attach('1.3');const key=(type,code,key,vk,mod=0)=>wc.debugger.sendCommand('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode:vk,modifiers:mod,text:type==='keyDown'&&key.length===1&&!mod?key:''});
    for(const [code,ch,v] of [['Semicolon','Ж',186],['KeyA','a',65],['Period','.',190],['Comma',',',188]]){await key('keyDown',code,ch,v);await key('keyUp',code,ch,v)}
    await key('rawKeyDown','ControlLeft','Control',17,2);await key('rawKeyDown','KeyA','a',65,2);await key('keyUp','KeyA','a',65,2);await key('keyUp','ControlLeft','Control',17);
    const tap=async(x,y)=>{for(const [type,buttons] of [['mouseMoved',0],['mousePressed',1],['mouseReleased',0]])await wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1})};
    // CDP uses viewport pixels; when scaled, not every remote pixel is reachable. Calculate the fixture oracle from the actual client event and painted bounds, independently of the application's handler.
    await j(`window.__qaFitClick = null; document.querySelector('.rdp-view canvas').addEventListener('pointerdown',e=>{const r=e.currentTarget.getBoundingClientRect();window.__qaFitClick=[Math.floor((e.clientX-r.x)*1024/r.width),Math.floor((e.clientY-r.y)*768/r.height)]},{once:true,capture:true}); true`);
    await tap(...snap.point); await wait(()=>j('Array.isArray(window.__qaFitClick)'),'scaled click observation');snap.fitRemote=await j('window.__qaFitClick');assert(Math.abs(snap.fitRemote[0]-256)<=2&&Math.abs(snap.fitRemote[1]-192)<=2);
    await require('./dialog-pointer.cjs')(j,(m,p)=>wc.debugger.sendCommand(m,p),'[data-rdp-scale]');
    const nativePoint=await j(`(()=>{const c=document.querySelector('.rdp-view canvas'),r=c.getBoundingClientRect();if(Math.abs(r.width-1024)>.05||Math.abs(r.height-768)>.05)throw Error('unexpected 1:1 dimensions');return [Math.ceil(r.x+r.width/4),Math.ceil(r.y+r.height/4)]})()`);
    await tap(...nativePoint); await require('./dialog-pointer.cjs')(j,(m,p)=>wc.debugger.sendCommand(m,p),'[data-rdp-scale]');await sleep(180);
    try{await require('./rdp-diagnostics-flow.cjs')(wc,output)}finally{wc.debugger.detach()}
   }
   await j(`(()=>{const t=[...document.querySelectorAll('.tab-close')].find(x=>x.parentElement.innerText.includes('RDPQA-input'));if(!t)throw Error('missing RDP tab close');t.click()})()`);await wait(()=>j('!!document.querySelector(".home-session") && !document.querySelector(\'canvas[tabindex="0"]\')'),'tab remained open');
  }
  fs.writeFileSync(path.join(output,'rdp-input-renderer.json'),JSON.stringify({sessions:snapshots.length,prompts,snapshots,packagedMain:target,isolatedProfile:true},null,2));console.log('RDP_INPUT_RENDERER_PASS');clearTimeout(watchdog);app.exit(0);
 }catch(e){console.error(e?.message || 'UI fixture failed');clearTimeout(watchdog);app.exit(1)}
});
