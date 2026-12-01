'use strict';
const {app,BrowserWindow,session}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {profile,base,output}=require('./env.cjs'), {samePath}=require('./isolation.cjs');
const marker='disposable-browser-marker', timer=setTimeout(()=>app.exit(7),15000);timer.unref();
app.whenReady().then(async()=>{
  const storage=session.defaultSession.getStoragePath();assert(samePath(storage,profile),'default session is not isolated');
  const html=path.join(base,'marker.html');fs.writeFileSync(html,'<!doctype html><title>Portico isolated fixture</title>',{flag:'wx'});
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
  await win.loadFile(html);await win.webContents.executeJavaScript(`localStorage.setItem('qa',${JSON.stringify(marker)})`);
  session.defaultSession.flushStorageData();const loaded=new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
  win.webContents.reload();await loaded;assert.equal(await win.webContents.executeJavaScript("localStorage.getItem('qa')"),marker);
  const dirs=Object.fromEntries(['userData','sessionData','temp','appData','logs','crashDumps','downloads'].map(k=>[k,path.relative(base,app.getPath(k))]));
  assert(fs.existsSync(path.join(profile,'Local Storage','leveldb')),'no persistent Chromium storage within profile');
  fs.writeFileSync(path.join(output,'isolation-probe.json'),JSON.stringify({completed:true,dirs,storage:path.relative(base,storage),markerAfterReload:true,electron:process.versions.electron},null,2),{flag:'wx'});
  console.log('QA_ISOLATION_PASS',JSON.stringify(dirs));win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e.message);app.exit(1);});
