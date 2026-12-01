'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const expected=require('./expected-checks.json');
function freshRun(parent){fs.mkdirSync(parent,{recursive:true});return fs.mkdtempSync(path.join(fs.realpathSync.native(parent),'run-'));}
function checkReport(dir,name){
  if(!Object.hasOwn(expected,name)) throw Error('Unknown QA suite');
  const file=path.join(dir,name+'.json'),st=fs.lstatSync(file);
  assert(st.isFile() && st.size>0 && st.size<1024*1024,'invalid QA evidence file');
  const r=JSON.parse(fs.readFileSync(file,'utf8'));
  assert(Array.isArray(r.checks));assert.equal(r.checks.length,expected[name].length,`${name}: incomplete or changed coverage`);
  let labels;
  if(name==='sftp-save-atomic') {labels=r.checks;assert.equal(r.originalWrites,0);assert.equal(r.successfulRenames,3);assert.equal(r.quotaBytes,32768);}
  else {assert.equal(r.completed,true);assert(r.checks.every(c=>c && c.pass===true));labels=r.checks.map(c=>c.name);}
  assert(labels.every(n=>typeof n==='string' && n.trim()));assert.equal(new Set(labels).size,labels.length,'duplicate QA check');
  assert.deepEqual([...labels].sort(),[...expected[name]].sort(),`${name}: unexpected or omitted scenario`);
  return labels.length;
}
module.exports={freshRun,checkReport};
