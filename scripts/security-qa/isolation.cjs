'use strict';
// Test code only. Create the Chromium profile BEFORE spawning Electron, then verify it in the QA host.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const layout={profile:'profile',tmp:'tmp',roaming:'roaming',local:'local',cache:'cache',data:'data',logs:'logs',crashes:'crashes',home:'home',downloads:'downloads'};
if(process.platform==='win32') {layout.roaming=path.join('home','AppData','Roaming');layout.local=path.join('home','AppData','Local');}
const marker='.portico-qa-root'; const signature='PORTICO DISPOSABLE QA v1\n';
function paths(base) {return {base,...Object.fromEntries(Object.entries(layout).map(([k,v])=>[k,path.join(base,v)]))};}
function createIsolation(parent=process.env.TMPDIR || os.tmpdir()) {
  if(!path.isAbsolute(parent)) throw Error('Absolute QA temp parent required');
  const root=fs.realpathSync.native(parent), base=fs.mkdtempSync(path.join(root,'portico-qa-'));
  const box=paths(base);
  for(const k of Object.keys(layout)) fs.mkdirSync(box[k],{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(base,marker),signature,{flag:'wx',mode:0o600});return box;
}
function samePath(a,b){return typeof a==='string' && path.isAbsolute(a) && path.relative(a,b)==='';}
function envPaths(box){return {HOME:box.home,USERPROFILE:box.home,APPDATA:box.roaming,LOCALAPPDATA:box.local,TEMP:box.tmp,TMP:box.tmp,TMPDIR:box.tmp,
  XDG_CONFIG_HOME:box.roaming,XDG_CACHE_HOME:box.cache,XDG_DATA_HOME:box.data,XDG_STATE_HOME:box.local};}
const osVars=new Set(('PATH PATHEXT SYSTEMROOT WINDIR COMSPEC SYSTEMDRIVE OS USERNAME USERDOMAIN '+
  'PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 PROGRAMDATA ALLUSERSPROFILE PUBLIC NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE COMPUTERNAME '+
  'USER LOGNAME LANG LC_ALL LC_CTYPE DISPLAY WAYLAND_DISPLAY XDG_RUNTIME_DIR XAUTHORITY').split(' '));
function prepareChildEnv(box,options={}) {
  const env={};
  for(const [k,v] of Object.entries(options.parentEnv || process.env)) {
    const name=k.toUpperCase();if(osVars.has(name)) env[name]=v;
  }
  Object.assign(env,envPaths(box),{PORTICO_QA_ROOT:box.base,PORTICO_QA_PARENT:path.dirname(box.base)});
  if(process.platform==='win32') {env.HOMEDRIVE=path.parse(box.home).root.replace(/[\\/]$/,'');env.HOMEPATH=box.home.slice(env.HOMEDRIVE.length);}
  if(options.output) env.PORTICO_QA_OUTPUT=path.resolve(options.output);
  if(options.main) env.PORTICO_QA_APP_MAIN=path.resolve(options.main);
  if(options.python) env.PORTICO_QA_PYTHON=fs.realpathSync.native(options.python);
  if(options.setup) {
    if(!samePath(options.setup,path.join(box.tmp,'fixture-input.json'))) throw Error('QA input outside the isolated temp folder');
    env.PORTICO_QA_SETUP_FILE=options.setup;
  }
  return env;
}
function electronLaunch(box,host,extra=[],options={}) {
  if(!path.isAbsolute(host) || extra.some(x=>typeof x!=='string' || /^-{1,2}(?:user-data-dir|disk-cache-dir|profile-directory|log-file|crash-dumps-dir)(?:=|$)/i.test(x)))
    throw Error('Invalid host or conflicting Electron path switch');
  return {env:prepareChildEnv(box,options),args:[`--user-data-dir=${box.profile}`,host,...extra]};
}
function checkBootstrap(env,switchValue){
  const base=env.PORTICO_QA_ROOT,parent=env.PORTICO_QA_PARENT;
  if(typeof base!=='string'||!path.isAbsolute(base)||!samePath(parent,path.dirname(base))||!/^portico-qa-[A-Za-z0-9]{6}$/.test(path.basename(base)))
    throw Error('Use the isolated QA launcher (node scripts/security-qa/launch.cjs); no disposable root');
  const box=paths(base);
  if(!samePath(switchValue,box.profile)) throw Error('Missing or mismatched early --user-data-dir switch');
  for(const [key,expected] of Object.entries(envPaths(box))) if(!samePath(env[key],expected)) throw Error(`QA path mismatch: ${key}`);
  for(const dir of [base,...Object.keys(layout).map(k=>box[k])]) {
    if(!fs.lstatSync(dir).isDirectory() || !samePath(fs.realpathSync.native(dir),dir)) throw Error('QA path is linked or not a directory');
  }
  const mark=path.join(base,marker),st=fs.lstatSync(mark);
  if(!st.isFile() || st.size!==Buffer.byteLength(signature) || fs.readFileSync(mark,'utf8')!==signature) throw Error('Invalid disposable QA marker');
  return box;
}
function electronPaths(box){return {appData:box.roaming,userData:box.profile,sessionData:box.profile,temp:box.tmp,logs:box.logs,crashDumps:box.crashes,downloads:box.downloads};}
function assertElectronPaths(app,box){
  for(const [k,expected] of Object.entries(electronPaths(box))) if(!samePath(app.getPath(k),expected)) throw Error(`Actual Electron path outside QA: ${k}`);
}
function bindElectron(app){
  if(app.isReady()) throw Error('Too late to isolate Electron');
  const box=checkBootstrap(process.env,app.commandLine.getSwitchValue('user-data-dir'));
  for(const [k,v] of Object.entries(electronPaths(box))) {if(k==='logs') app.setAppLogsPath(v);else app.setPath(k,v);}
  assertElectronPaths(app,box);return box;
}
module.exports={createIsolation,prepareChildEnv,electronLaunch,checkBootstrap,assertElectronPaths,bindElectron,samePath};
