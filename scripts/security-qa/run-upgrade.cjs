'use strict';
// Two real Electron versions, one new profile. Never use an installed user's data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createIsolation}=require('./isolation.cjs'),{launchSync}=require('./launch.cjs'),{freshRun}=require('./report-check.cjs');
const root=path.resolve(__dirname,'../..');
if(!process.argv[2]) throw Error('Pass a separate disposable Portico / Electron 33.4.11 application directory');
const old=fs.realpathSync.native(process.argv[2]);assert.notEqual(old,root);
assert.equal(require(path.join(old,'package.json')).name,'portico');assert.equal(require(path.join(old,'node_modules/electron/package.json')).version,'33.4.11');
const box=createIsolation(),out=freshRun(process.env.PORTICO_QA_OUTPUT || path.join(root,'artifacts/security-qa'));
console.log('QA_RESULTS',out);
for(const [app,phase] of [[old,'seed'],[root,'verify']]){
  const r=launchSync(box,path.join(__dirname,'migration.cjs'),['--qa-phase',phase,'--qa-app',app],{exe:require(path.join(app,'node_modules/electron')),output:out,timeout:65000});
  if(r.stdout) process.stdout.write(r.stdout);if(r.stderr) process.stderr.write(r.stderr);if(r.error) throw r.error;assert.equal(r.status,0,phase+' did not finish');
}
const result=JSON.parse(fs.readFileSync(path.join(box.base,'upgrade.json'),'utf8'));assert.equal(result.pass,true);
fs.writeFileSync(path.join(out,'upgrade.json'),JSON.stringify(result,null,2),{flag:'wx'});console.log('CROSS_VERSION_PASS',result.from,'->',result.to);
