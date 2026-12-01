'use strict';
// Never accept the previous run's JSON, even if a child quits gracefully without writing anything.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {createIsolation,electronLaunch}=require('./isolation.cjs'), {launchSync,cases}=require('./launch.cjs');
const {freshRun,checkReport}=require('./report-check.cjs');
const root=path.resolve(__dirname,'../..');
const out=freshRun(path.resolve(process.env.PORTICO_QA_OUTPUT || path.join(root,'artifacts/security-qa')));
console.log('QA_RESULTS',out);
const result={platform:process.platform,started:new Date().toISOString(),checks:{},passed:false};
function record(name,r){
  const log=(r.stdout || '')+(r.stderr || '');fs.writeFileSync(path.join(out,name+'.log'),log,{flag:'wx'});
  process.stdout.write(log);if(r.error) throw r.error;assert.equal(r.status,0,name+' failed');return log;
}
function nodeSuite(name,expected){
  const file=path.join(__dirname,name+'.test.cjs'),box=createIsolation();
  const {env}=electronLaunch(box,file,[],{output:out});
  const r=spawnSync(process.execPath,['--test','--test-reporter=tap',file],{cwd:root,env,encoding:'utf8',timeout:110000,windowsHide:true});
  const log=record(name,r),count=Number(/^# pass (\d+)\s*$/m.exec(log)?.[1]);
  assert.equal(count,expected,name+' pass count');assert.match(log,/^# fail 0\s*$/m);assert.match(log,/^# skipped 0\s*$/m);return count;
}
try{
  for(const [name,count] of Object.entries({state:10,'rdp-lifecycle':4,'rdp-monitor':8,'rdp-wheel':7,'ssh-metrics':8,'export-boundary':1,isolation:5,'report-check':3})) result.checks[name]=nodeSuite(name,count);
  record('isolation-probe',launchSync(createIsolation(),cases.get('isolation-probe'),[],{output:out}));
  const proof=JSON.parse(fs.readFileSync(path.join(out,'isolation-probe.json'),'utf8'));
  assert(proof.completed===true && proof.markerAfterReload===true && proof.storage==='profile');result.checks['electron-paths']=1;
  for(const name of [...(process.platform==='win32'?['integration','adapters']:['integration']),'sftp-save-atomic']){
    record(name,launchSync(createIsolation(),cases.get(name),[],{output:out}));result.checks[name]=checkReport(out,name);
  }
  result.passed=true;
} finally {
  result.ended=new Date().toISOString();fs.writeFileSync(path.join(out,'security-qa.json'),JSON.stringify(result,null,2),{flag:'wx'});
}
