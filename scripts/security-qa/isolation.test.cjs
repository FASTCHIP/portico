'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {createIsolation, electronLaunch, checkBootstrap, assertElectronPaths} = require('./isolation.cjs');
function setup(t) {
  const parent=fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(),'portico-test-root-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  return {parent, box:createIsolation(parent)};
}
const host=path.join(__dirname,'integration.cjs');
function input(box,env={},args=[]) {return electronLaunch(box,host,args,{parentEnv:env});}

test('fresh directories for separate Electron processes', t=>{
  const {parent,box}=setup(t), other=createIsolation(parent);
  assert.notEqual(box.base,other.base); assert.notEqual(box.profile,other.profile);
  for (const p of [box.profile,box.tmp,box.roaming,box.local,box.cache,box.data,box.logs,box.crashes,box.home]) {
    const relative=path.relative(box.base,p);assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative)); assert(fs.statSync(p).isDirectory());
  }
});
test('child gets only selected settings and chromium switch before entrypoint', t=>{
  const {box}=setup(t);
  const {args,env}=input(box,{Path:process.env.PATH, appdata:'wrong', LocalAppData:'wrong', tMpDiR:'wrong',
    Node_Options:'fixture', ELECTRON_RUN_AS_NODE:'1', VITE_DEV_SERVER_URL:'fixture',
    MOBADECK_CRED_FILE:'fixture', PORTICO_QA_APP_MAIN:'fixture', SSH_AUTH_SOCK:'fixture', PRIVATE_FIXTURE:'value'},['4242']);
  assert.deepEqual(args,[`--user-data-dir=${box.profile}`,host,'4242']);
  assert.equal(env.APPDATA,box.roaming); assert.equal(env.LOCALAPPDATA,box.local);assert.equal(env.HOME,box.home);assert.equal(env.USERPROFILE,box.home);
  for (const k of ['TMP','TEMP','TMPDIR']) assert.equal(env[k],box.tmp);
  for (const k of ['PRIVATE_FIXTURE','MOBADECK_CRED_FILE','NODE_OPTIONS','SSH_AUTH_SOCK','PORTICO_QA_APP_MAIN','ELECTRON_RUN_AS_NODE','VITE_DEV_SERVER_URL'])
    assert(!Object.keys(env).some(x=>x.toUpperCase()===k));
  if(process.platform==='win32') {assert.equal(env.APPDATA,path.join(env.USERPROFILE,'AppData','Roaming'));assert.equal(env.LOCALAPPDATA,path.join(env.USERPROFILE,'AppData','Local'));}
  assert.equal(checkBootstrap(env,box.profile).base,box.base);
});
test('cannot replace the early profile with another switch',t=>{
  const {box}=setup(t);
  for(const x of ['--user-data-dir=outside','--USER-DATA-DIR','--disk-cache-dir=foo'])
    assert.throws(()=>input(box,{},[x]),/switch/i);
});
test('absent marker, wrong startup switch and mismatched temp/appdata fail before main',t=>{
  const {box}=setup(t),{env}=input(box);
  assert.throws(()=>checkBootstrap({},box.profile));assert.throws(()=>checkBootstrap(env,''));
  assert.throws(()=>checkBootstrap(env,box.local));
  for(const k of ['TMP','TEMP','TMPDIR','APPDATA','LOCALAPPDATA','XDG_CONFIG_HOME','XDG_CACHE_HOME','HOME','USERPROFILE'])
    assert.throws(()=>checkBootstrap({...env,[k]:box.logs},box.profile));
});
test('actual Electron paths must equal the isolated layout',t=>{
  const {box}=setup(t);
  const values={userData:box.profile,sessionData:box.profile,temp:box.tmp,appData:box.roaming,logs:box.logs,crashDumps:box.crashes,downloads:box.downloads};
  assert.doesNotThrow(()=>assertElectronPaths({getPath:k=>values[k]},box));
  for(const key of Object.keys(values)) assert.throws(()=>assertElectronPaths({getPath:k=>k===key?box.base:values[k]},box));
});
