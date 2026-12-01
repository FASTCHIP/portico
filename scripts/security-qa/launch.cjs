'use strict';
// Node parent, never production code. Every child gets a fresh Chromium bootstrap unless explicitly shared by migration.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {createIsolation,electronLaunch}=require('./isolation.cjs');
const {freshRun,checkReport}=require('./report-check.cjs');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const cases=new Map(['isolation-probe','integration','adapters','sftp-save-atomic','sftp-browser','sftp-editor','rdp-editor','rdp-cert-ui','rdp-input-ui','rdp-remember-ui','rdp-monitor-ui','ssh-status-ui','account-editor','accounts','close-ssh','ru-moba'].map(n=>[n,path.join(__dirname,n+'.cjs')]));
cases.set('agent-loopback',path.join(root,'scripts/agent/end-to-end.cjs'));
function launchSync(box, host, extra=[], options={}) {
  const {args,env}=electronLaunch(box,host,extra,options);
  return spawnSync(options.exe || require('electron'),args,{cwd:options.cwd || root,env,encoding:'utf8',windowsHide:true,timeout:options.timeout || 90000,maxBuffer:8*1024*1024});
}
function main(argv){
  const name=argv.shift(), host=cases.get(name);if(!host) throw Error('Expected QA case: '+[...cases.keys()].join(', '));
  let main,python, parent=process.env.PORTICO_QA_OUTPUT || path.join(root,'artifacts/security-qa');const params=[];
  while(argv.length){const x=argv.shift();if(x==='--main' || x==='--output'){const v=argv.shift();if(!v) throw Error('Missing '+x);
      if(x==='--main') {if(!['integration','sftp-save-atomic','rdp-cert-ui','rdp-input-ui','rdp-editor','rdp-remember-ui','rdp-monitor-ui','ssh-status-ui','close-ssh'].includes(name)) throw Error('This QA host cannot test a packaged main');main=fs.realpathSync.native(path.resolve(v));if(path.basename(main)!=='main.js') throw Error('Expected a built main.js');}else parent=path.resolve(v);
    }else if(x==='--python' && name==='agent-loopback') {const v=argv.shift();if(!v || !path.isAbsolute(v) || !/^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(path.basename(v))) throw Error('Expected an explicit absolute QA Python interpreter path');python=fs.realpathSync.native(v);}
    else params.push(x);
  }
  if(name==='rdp-cert-ui') {if(params.length!==1||!/^\d+$/.test(params[0])||+params[0]<=1024||+params[0]>65535) throw Error('Expected a single loopback fixture port');}
  else if(params.length) throw Error('Unexpected QA argument');
  const box=createIsolation(),output=freshRun(parent);console.log('QA_RESULTS',output);
  let setup;
  if(name==='rdp-input-ui'||name==='rdp-remember-ui'){
    const b=Buffer.alloc(2049);let n=0,k;while(n<b.length&&(k=fs.readSync(0,b,n,b.length-n,null))>0)n+=k;
    assert(n>0 && n<b.length,'invalid synthetic fixture size');const x=JSON.parse(b.toString('utf8',0,n));
    assert(x.host==='127.0.0.1' && x.user==='fixture' && Number.isInteger(x.port) && x.port>1024 && x.port<65536 && /^[a-f0-9]{40}$/.test(x.password) && /^[a-f0-9]{64}$/.test(x.certSha256),'invalid loopback fixture');
    setup=path.join(box.tmp,'fixture-input.json');fs.writeFileSync(setup,b.subarray(0,n),{flag:'wx',mode:0o600});b.fill(0);
  }
  let r;try {r=launchSync(box,host,params,{output,main,python,setup});} finally {if(setup)fs.rmSync(setup,{force:true});}
  if(r.stdout) process.stdout.write(r.stdout);if(r.stderr) process.stderr.write(r.stderr);
  if(r.error) throw r.error;if(r.status!==0) {process.exitCode=r.status || 1;return r;}
  const read=n=>JSON.parse(fs.readFileSync(path.join(output,n+'.json'),'utf8'));
  if(['integration','adapters','sftp-save-atomic'].includes(name)) checkReport(output,name);
  else if(name==='close-ssh') {const p=read('close-ssh');assert(p.completed===true && p.connected===true && p.closed===true);}
  else if(name==='isolation-probe') {const p=read(name);assert(p.completed===true && p.markerAfterReload===true && p.storage==='profile');}
  else if(name==='rdp-input-ui') {const p=read('rdp-input-renderer');assert(p.isolatedProfile===true && p.sessions===2 && p.prompts===1);}
  else if(name==='rdp-monitor-ui'){const p=read(name);assert(p.passed&&p.isolated&&p.rdp==='inert'&&p.collector==='real-localhost-only'&&p.remoteConnections===0&&p.renderedCpuRamVolumes&&p.staleResultDiscarded);assert.deepEqual(p.refused,['declined','access','cooldown','busy','ended']);assert.equal(p.prompts,2);assert.equal(p.localSamples,2);}
  else if(name==='ssh-status-ui'){const p=read(name);assert(p.passed&&p.loopbackOnly&&p.peers===2&&p.oneSftpPerSsh&&p.readOnly&&p.noPollWhenDisabled&&p.noCrossPane&&p.footerUnchanged&&p.refusalDidNotCloseShell);assert.deepEqual([...p.checks].sort(),[...require('./ssh-status-checks.json')].sort());}
  else if(name==='rdp-remember-ui'){const p=read('rdp-remember');assert(p.passed===true&&p.prompts===1&&p.authenticated===6&&p.repeatLoginWithoutTyping===true&&p.namedAccountWorkedInAnotherSession===true&&p.accountConfirmations===1&&p.rejected===1&&p.cleartextAbsent===true&&p.duplicateAtomic===true);}
  else if(name==='rdp-editor'){const p=read('rdp-dialog-flow'),{standardChecks,consentChecks}=require('./rdp-dialog-flow.cjs');assert(p.passed===true&&p.promptCount===2);assert.deepEqual([...p.checks].sort(),[...standardChecks,...consentChecks].sort());}
  else if(name==='agent-loopback') {const p=read(name);assert(p.scope==='loopback-ssh2' && p.passed===true && Array.isArray(p.checks));assert.deepEqual([...p.checks].sort(),[...require('./expected-checks.json')[name]].sort(),'incomplete agent checks');}
  else {
    const marks={'sftp-browser':'PASS: auto-SFTP, nested directory','sftp-editor':'ABOUT_PASS; CODEMIRROR_HIGHLIGHT_PASS','rdp-editor':'RDP_UI_PASS:', 'rdp-cert-ui':'RDP_CERT_UI_PASS:', 'account-editor':'PASS: two named sessions','accounts':'ACCOUNTS_PASS:', 'ru-moba':'PASS RU default; EN/RU switch'};
    assert(marks[name] && (r.stdout||'').split(String.fromCharCode(10)).some(l=>l.startsWith(marks[name])),'missing completion evidence: '+name);
  }
  return r;
}
module.exports={launchSync,cases};
if(require.main===module){try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=1;}}
