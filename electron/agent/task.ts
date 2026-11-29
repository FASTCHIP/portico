import {randomBytes} from 'node:crypto';
import type {Client,ClientChannel} from 'ssh2';
import {Fault} from './catalog';
// Printable ASCII and a short review budget make the entire immutable plan visible in the native dialog.
export function taskPlan(x:unknown):readonly (readonly string[])[]{
 if(!Array.isArray(x)||x.length<1||x.length>4||JSON.stringify(x).length>480)throw new Fault('invalid_task');
 return Object.freeze(x.map(v=>{if(!Array.isArray(v)||!v.length||v.length>12||!v.every(s=>typeof s==='string'&&/^[\x20-\x7e]{1,180}$/.test(s))||!/^\/(?:[A-Za-z0-9_+.-]+\/)*[A-Za-z0-9_+.-]+$/.test(v[0]))throw new Fault('invalid_task');return Object.freeze([...v] as string[])}));
}
const sq=(s:string)=>"'"+s.replace(/'/g,"'\\''")+"'";
export async function runTask(x:unknown,approve:(preview:string)=>Promise<boolean>,guard:()=>void,execute:(p:ReturnType<typeof taskPlan>)=>Promise<unknown>){const plan=taskPlan(x);guard();if(!await approve(plan.map((v,i)=>`${i+1}. ${JSON.stringify(v)}`).join('\n')))throw new Fault('approval_denied');guard();return execute(plan);}
// sudo reads the secret only during validation. No submitted executable starts before stdin closes.
export function taskChannel(c:Client,p:ReturnType<typeof taskPlan>,secret:()=>Promise<string>,guard:()=>void,signal:AbortSignal){return new Promise<{completed:true}>((res,rej)=>{
 const n=randomBytes(24).toString('hex'),prompt='P'+n,gate='G'+n;let socket:ClientChannel|undefined,done=false,used=false,released=false,buf='',size=0;
 const finish=(code?:string)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);c.removeListener('close',lost);socket?.destroy();return code?rej(new Fault(code)):res({completed:true})};const abort=()=>finish('revoked'),lost=()=>finish('connection_lost');const timer=setTimeout(()=>finish('task_timeout'),45000);signal.addEventListener('abort',abort,{once:true});c.once('close',lost);if(signal.aborted)return abort();
 const script=`/usr/bin/sudo -S -p ${sq(prompt)} -v || exit 71; printf %s ${sq(gate)} >&2; IFS= read -r go && [ "$go" = ${sq(n)} ] || exit 72; exec </dev/null; `+p.map(v=>'/usr/bin/sudo -n -- '+v.map(sq).join(' ')).join(' && ');
 c.exec('/bin/sh -c '+sq(script),{pty:false},(err,s)=>{if(err)return lost();if(done){s.destroy();return}socket=s;s.on('error',lost);s.resume();s.stderr.on('data',async (b:Buffer)=>{if(done||released)return;size+=b.length;if(size>2048)return finish('unsupported_authentication');buf+=b.toString('utf8');try{guard();if(buf===prompt&&!used){used=true;buf='';const pw=await secret();guard();if(done||released||!pw||/[\r\n\0]/.test(pw))return finish('credential_unavailable');s.write(pw+'\n');}else if(buf===gate){guard();released=true;buf='';s.end(n+'\n');}else if(!prompt.startsWith(buf)&&!gate.startsWith(buf)||buf===prompt&&used)finish('unsupported_authentication');}catch{abort()}});s.once('close',(code:number)=>{try{guard();finish(released&&code===0?undefined:'task_failed')}catch{abort()}});
 });});}
