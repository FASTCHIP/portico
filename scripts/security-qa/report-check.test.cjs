'use strict';
const {test} = require('node:test'); const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {freshRun, checkReport} = require('./report-check.cjs');
function root(t){const p=fs.mkdtempSync(path.join(process.env.TMPDIR||os.tmpdir(),'portico-result-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
const expected=require('./expected-checks.json');
const integ=(n,suite='integration')=>({completed:true,checks:expected[suite].slice(0,n).map(name=>({name,pass:true}))});
const put=(p,n,r)=>fs.writeFileSync(path.join(p,n+'.json'),JSON.stringify(r));
test('old success and concurrent runs cannot satisfy a run without new evidence',t=>{
  const parent=root(t);put(parent,'integration',integ(36)); const a=freshRun(parent),b=freshRun(parent);
  assert.notEqual(a,b);put(a,'integration',integ(36));assert.equal(checkReport(a,'integration'),36);
  assert.throws(()=>checkReport(b,'integration'));
});
test('partial, duplicated, unfinished or non-boolean checks do not pass',t=>{
  const p=freshRun(root(t));const duplicate=integ(36);duplicate.checks[1].name=duplicate.checks[0].name;
  const nonBoolean=integ(36);nonBoolean.checks[1].pass='true';
  const substituted=integ(36);substituted.checks[0].name='unreviewed replacement';
  for(const v of [integ(1),duplicate,nonBoolean,substituted,{...integ(36),completed:false}]) {put(p,'integration',v);assert.throws(()=>checkReport(p,'integration'));}
  put(p,'adapters',integ(8,'adapters'));assert.equal(checkReport(p,'adapters'),8);
});
test('SFTP gates require all scenarios and matching telemetry',t=>{
 const p=freshRun(root(t)),r={checks:expected['sftp-save-atomic'],originalWrites:0,successfulRenames:3,quotaBytes:32768};
 put(p,'sftp-save-atomic',r);assert.equal(checkReport(p,'sftp-save-atomic'),10);
 for(const v of [{...r,checks:r.checks.slice(1)},{...r,originalWrites:1},{...r,successfulRenames:0},{...r,quotaBytes:0}]) {put(p,'sftp-save-atomic',v);assert.throws(()=>checkReport(p,'sftp-save-atomic'));}
});
