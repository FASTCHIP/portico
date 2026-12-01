'use strict';
const {test}=require('node:test'), A=require('node:assert/strict');
const path=require('node:path'), fs=require('node:fs'), Module=require('node:module');
const file=path.resolve(__dirname,'../../src/rdpWheel.ts');
const m=new Module(file,module);m._compile(require('esbuild').transformSync(fs.readFileSync(file,'utf8'),{loader:'ts',format:'cjs'}).code,file);
const {wheelEncoder,canvasPoint}=m.exports;
const up=0x278,down=0x388,right=0x478,left=0x588;
test('one mouse notch; signed 9-bit fields and independent axes',()=>{
 const send=wheelEncoder();A.deepEqual(send(0,0,-100),[up]);A.deepEqual(send(0,0,100),[down]);
 A.deepEqual(send(0,100,0),[right]);A.deepEqual(send(0,-100,0),[left]);A.deepEqual(send(0,-100,100),[down,left]);
});
test('several ticks preserved, each usable by applications expecting WHEEL_DELTA',()=>{
 const send=wheelEncoder();A.deepEqual(send(0,0,300),[down,down,down]);A.deepEqual(send(0,0,-200),[up,up]);
});
test('precision deltas accumulate without scrolling one notch per event',()=>{
 const send=wheelEncoder();for(let i=0;i<7;i++)A.deepEqual(send(0,0,12.5),[]);A.deepEqual(send(0,0,12.5),[down]);
 A.deepEqual(send(0,0,-25),[]);A.deepEqual(send(0,0,25),[]);A.deepEqual(send(0,0,99),[]);A.deepEqual(send(0,0,1),[down]);
});
test('line and page units do not depend on framebuffer scale',()=>{
 const send=wheelEncoder();A.deepEqual(send(1,0,3),[down]);A.deepEqual(send(1,-6,0),[left,left]);A.deepEqual(send(2,1,-1),[up,right]);
});
test('bounded work and bad input cannot poison future scrolls',()=>{
 const send=wheelEncoder();A.deepEqual(send(9,0,100),[]);A.deepEqual(send(0,NaN,Infinity),[]);
 A.deepEqual(send(0,0,1e308),Array(12).fill(down));A.deepEqual(send(0,0,-100),[up]);
});
test('fractional motion is per axis and per session',()=>{
 const one=wheelEncoder(),two=wheelEncoder();A.deepEqual(one(0,60,40),[]);A.deepEqual(two(0,40,60),[]);
 A.deepEqual(one(0,40,0),[right]);A.deepEqual(one(0,0,60),[down]);A.deepEqual(two(0,0,40),[down]);
});
test('point mapping uses painted bounds in fit and native modes, clamps distinct edges',()=>{
 const c={width:1024,height:768,getBoundingClientRect:()=>({left:80,top:25,width:512,height:384})};
 A.equal(canvasPoint(c,208,121),256*65536+192);A.equal(canvasPoint(c,-400,-200),0);A.equal(canvasPoint(c,600,500),1023*65536+767);
 c.getBoundingClientRect=()=>({left:-50,top:-17,width:1024,height:768});A.equal(canvasPoint(c,200,50),250*65536+67);
 c.getBoundingClientRect=()=>({left:0,top:0,width:0,height:0});A.equal(canvasPoint(c,0,0),null);
});
