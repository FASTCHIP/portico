'use strict';
// Close the real window with SSH still connected. A premature graceful exit is not a pass.
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {profile,output}=require('./env.cjs');
const target=path.resolve(process.env.PORTICO_QA_APP_MAIN || path.join(__dirname,'../../dist-electron/main.js'));
let connected=false,closed=false;
const fail=err=>{console.error('CLOSE_FAIL',err.message);app.exit(1);};
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
const timer=setTimeout(()=>fail(Error('timeout waiting for SSH window close')),18000);timer.unref();
app.on('will-quit',()=>{
  if(!connected || !closed){process.exitCode=2;return;}
  fs.writeFileSync(path.join(output,'close-ssh.json'),JSON.stringify({completed:true,connected,closed,main:target}),{flag:'wx'});
  console.log('CLOSE_PASS: window quit with connected SSH');
});
require(target);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  const peer=await require('./fixture.cjs').start();assert.equal(peer.HOST,'127.0.0.1');
  fs.writeFileSync(path.join(profile,'known_hosts.json'),JSON.stringify(peer.pins));
  let win;
  for(let i=0;i<160;i++){
    win=BrowserWindow.getAllWindows()[0];if(win && await win.webContents.executeJavaScript('!!document.querySelector("#topbar-import")').catch(()=>false))break;
    win=null;await pause(50);
  }
  assert(win,'no Portico window with initialized renderer');const j=expr=>win.webContents.executeJavaScript(expr);
  const cfg={host:peer.HOST,port:peer.targetPort,username:'fixture',password:peer.password,auth:'password'};
  await j(`window.portico.profiles.save(${JSON.stringify({id:'qa',name:'QA',protocol:'ssh',cfg})})`);
  const r=await j('window.portico.ssh.connect("qa-open","qa")');assert(r.ok,'fixture SSH connection failed');
  connected=true;win.once('closed',()=>{closed=true;});win.close();
}).catch(fail);
