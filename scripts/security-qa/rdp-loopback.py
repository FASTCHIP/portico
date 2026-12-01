"""Acceptance against a pinned NLA-only peer bound to 127.0.0.1; no operating-system accounts."""
import argparse, ctypes as C, hashlib, json, os, re, secrets, shutil, socket, ssl, struct
import subprocess as sp
import sys, tempfile, threading, time
from pathlib import Path
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
sys.path.insert(0,str(HERE.parent))
from native_runtime_lock import verify_runtime
# This fixture calls listener->Open(listener, "127.0.0.1", port); do not substitute a wildcard sample.
FIXTURE_HASHES={
    "portico-loopback-qa.exe": "c96ce334c00074e222a4e18c16f05178d1ac2937924e167d694b2ac3dca0149f",
    "libfreerdp-server3.dll": "14220c066934183ab95993b566ed49c38c1a84a7bcfe157ebf72488540468cef",
    "openssl.exe": "7204c0fb944c8ed3f1a1f9b1b97bdb5d37b2749c097c36246f450ff1da32395b",
    "test_icon.bmp": "d624a07ec286374997b70058111bfa998c1cb43fd448965eb2603453e74368ef"
}


def pinned(src,dst):
    with src.open('rb') as read,dst.open('xb') as write:shutil.copyfileobj(read,write)
    with dst.open('rb') as data:
        if hashlib.file_digest(data,'sha256').hexdigest()!=FIXTURE_HASHES[dst.name]:raise ValueError('unrecognized test tool: '+dst.name)


def synthetic_account(name,pw,d):
    class US(C.Structure):_fields_=[('Length',C.c_ushort),('Max',C.c_ushort),('Buf',C.c_void_p)]
    raw=pw.encode('utf-16le');buf=C.create_string_buffer(raw);result=C.create_string_buffer(16)
    u=US(len(raw),len(raw),C.addressof(buf));fn=C.WinDLL('advapi32').SystemFunction007;fn.argtypes=[C.POINTER(US),C.c_void_p];fn.restype=C.c_long
    if fn(C.byref(u),result)!=0:raise RuntimeError('temporary fixture setup failed')
    (d/'qa.sam').write_text(name+':::'+result.raw.hex()+':\n',encoding='ascii')


def native(mode,root,port,name,pw,certder,env,d,rec):
 rdp=root/'portico-rdp.exe'
 cli=sp.Popen([str(rdp)],cwd=root,env={**env,'WLOG_LEVEL':'WARN','WINPR_NATIVE_SSPI':'1'},stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE);timer=threading.Timer(15,lambda:cli.kill() if cli.poll() is None else None);timer.start()
 def put(b):cli.stdin.write(b);cli.stdin.flush()
 def com(t,a,b):put(struct.pack('<III',t,a,b))
 try:
  secret=secrets.token_hex(20) if mode=='wrong-password' else pw;put(b''.join(struct.pack('<I',len(x))+x for x in [b'127.0.0.1',name.encode(),b'',secret.encode()])+struct.pack('<III',port,1024,768));active=False
  while True:
   head=cli.stdout.read(8);assert len(head)==8,('ended before result',cli.poll());t,n=struct.unpack('<II',head); assert n<=2560*1600*4+8; data=cli.stdout.read(n);assert len(data)==n; rec['packets'].append(t)
   if t==3:
    parts=re.findall(rb'-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----', data);rec['cert_packet_bytes']=len(data);rec['cert_pem_blocks']=len(parts);rec['cert_wire_sha256']=hashlib.sha256(data).hexdigest();wire=ssl.PEM_cert_to_DER_cert(parts[0].decode('ascii')) if parts else data;rec['first_presented_sha256']=hashlib.sha256(wire).hexdigest();assert wire==certder,'presented certificate not equal to generated cert';rec['certificate_matches_fixture']=True;put(b'\x01')
   elif t==2:
    code=struct.unpack('<I',data)[0];rec['error_code']=f'0x{code:08x}';
    if mode=='wrong-password' and code==0x00020014 and rec['certificate_matches_fixture'] and not active:rec['passed']=True;break
    raise ValueError('connection rejected: '+rec['error_code'])
   elif t==1:active=True;com(1,0,0)
   elif t==5 and active:time.sleep(.05);com(1,0,0)
   elif t==4:
    size=struct.unpack('<II',data[:8]);assert active and rec['certificate_matches_fixture'] and size==(1024,768) and len(data)==8+4*size[0]*size[1];rec['frame']=list(size);rec['frame_bytes']=n-8;rec['frame_sha256']=hashlib.sha256(data[8:]).hexdigest();rec['distinct_rgba']=len(set(struct.iter_unpack('4B',data[8:])));
    if rec['distinct_rgba']<=1:
     # An initialized Windows GDI buffer is not evidence of drawn content. Ask again after paint.
     rec['blank_initial_frames']=rec.get('blank_initial_frames',0)+1;com(2,0x0800,(37<<16)|45);time.sleep(.09);com(1,0,0);continue
    rec['painted_pixel'] = list(data[8:12]);assert rec['painted_pixel'][:3]==[0x99,0x55,0x33],('unexpected bitmap color',rec['painted_pixel']);assert mode!='wrong-password';com(3,1,30);com(3,0,30);com(4,1,ord('Ж'));com(4,0,ord('Ж'));com(2,0x0800,(37<<16)|45)
    for i in range(100):
     p=(d/'server.log').read_bytes();
     if all(re.search(z,p) for z in [rb'QA_SCANCODE 30 (?!32768)',rb'QA_SCANCODE 30 32768',rb'QA_UNICODE 1046 (?!32768)',rb'QA_UNICODE 1046 32768',rb'QA_MOUSE 2048 37 45']):break
     time.sleep(.03)
    rec['server_input']=[s for s in p.decode('utf8','replace').splitlines() if s.startswith('QA_')][:30];assert i<99,rec['server_input'];rec['passed']=True;break
 finally:
  timer.cancel();
  if cli.poll() is None:cli.kill()
  _,err=cli.communicate(timeout=4);rec['client_status']=sorted(set(re.findall(rb'ERRCONNECT_[A-Z_]+',err)))
  rec['client_status']=[v.decode('ascii') for v in rec['client_status']]


def run(args,box,out,rec):
    if not __debug__ or os.name!='nt' or struct.calcsize('P')!=8:raise ValueError('requires non-optimized Windows x64 Python')
    root=args.runtime.resolve();verify_runtime(root,ROOT/'native/rdp/runtime-lock.win32-x64.json')
    d=box/'server';d.mkdir();tools=box/'tools';tools.mkdir();home=box/'home';roam=home/'AppData/Roaming';local=home/'AppData/Local';roam.mkdir(parents=True);local.mkdir();cache=box/'cache';cache.mkdir()
    for src,dst in [(args.peer,tools/'portico-loopback-qa.exe'),(args.peer.parent/'libfreerdp-server3.dll',tools/'libfreerdp-server3.dll'),(args.openssl,tools/'openssl.exe'),(args.icon,d/'test_icon.bmp')]:pinned(src,dst)
    sys32=Path(os.environ['SystemRoot'])/'System32'
    env={k:v for k,v in os.environ.items() if k.upper() in {'SYSTEMROOT','SYSTEMDRIVE','WINDIR','OS','COMSPEC','PATHEXT','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','PROGRAMDATA','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'}}
    env.update(PATH=os.pathsep.join(map(str,(root,sys32))),TEMP=str(box),TMP=str(box),TMPDIR=str(box),HOME=str(home),USERPROFILE=str(home),HOMEDRIVE=home.drive,HOMEPATH=str(home)[len(home.drive):],APPDATA=str(roam),LOCALAPPDATA=str(local),XDG_CONFIG_HOME=str(roam),XDG_CACHE_HOME=str(cache),XDG_DATA_HOME=str(local),OPENSSL_MODULES=str(root/'ossl-modules'))
    cfg=d/'openssl.cnf';cfg.write_text('[req]\ndistinguished_name=dn\n[dn]\n',encoding='ascii')
    sp.run([str(tools/'openssl.exe'),'req','-new','-x509','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.crt','-subj','/CN=localhost','-days','1','-config',str(cfg)],cwd=d,env=env,capture_output=True,check=True,timeout=10)
    certder=ssl.PEM_cert_to_DER_cert((d/'server.crt').read_text('ascii'));name='fixture';pw=secrets.token_hex(20);synthetic_account(name,pw,d)
    with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    log=d/'server.log'
    with log.open('xb') as sl,sp.Popen([str(tools/'portico-loopback-qa.exe'),'--port='+str(port)],cwd=d,env={**env,'WINPR_NATIVE_SSPI':'0','WLOG_LEVEL':'DEBUG'},stdout=sl,stderr=sl) as sv:
        try:
            time.sleep(.5)
            if sv.poll() is not None:raise RuntimeError('loopback peer exited before test')
            if args.mode in ('native','wrong-password'):
                native(args.mode,root,port,name,pw,certder,env,d,rec);return
            node=shutil.which('node');assert node,'Node interpreter missing'
            kind={'input-ui':'rdp-input-ui','remember-ui':'rdp-remember-ui','cert-ui':'rdp-cert-ui'}[args.mode];main=args.main.resolve(strict=True)
            argv=[node,str(HERE/'launch.cjs'),kind,'--main',str(main),'--output',str(out)];setup=b''
            if kind in ('rdp-input-ui','rdp-remember-ui'):setup=json.dumps(dict(host='127.0.0.1',port=port,user=name,password=pw,certSha256=hashlib.sha256(certder).hexdigest())).encode('utf8')
            else:argv.append(str(port))
            result=sp.run(argv,cwd=ROOT,input=setup,env={**env,'PATH':os.pathsep.join([str(Path(node).parent),str(sys32)])},capture_output=True,timeout=55)
            if result.returncode:
                # The QA host reports only assertion labels (never the one-time password).
                lines=result.stderr.decode('utf8','replace').replace(pw,'[removed]').splitlines()
                detail=' | '.join(line[:220] for line in lines if line.strip() and not line.lstrip().startswith(('at ', 'Node.js', 'C:\\', 'E:\\')) and 'dist-electron' not in line)[:900]
                raise RuntimeError(f'{kind}: child exited with {result.returncode}: {detail}')
            if kind=='rdp-input-ui':
                found=set(re.findall(r'^QA_(?:SCANCODE|UNICODE|MOUSE|BITMAP) [0-9 ]+',log.read_text('utf8',errors='replace'),re.M))
                needed={f'QA_UNICODE {ch} {flag}' for ch in (1046,97,46,44) for flag in (0,32768)}|{f'QA_SCANCODE {ch} {flag}' for ch in (29,30) for flag in (0,32768)}|{'QA_MOUSE 36864 256 192','QA_MOUSE 4096 256 192'}
                rr=list(out.glob('run-*/rdp-input-renderer.json')); panels=list(out.glob('run-*/rdp-diagnostics-ui.json'))
                if len(rr)!=1 or len(panels)!=1:raise RuntimeError('missing fresh renderer evidence')
                snap=json.loads(rr[0].read_text('utf8'))['snapshots'][0];fx,fy=snap['fitRemote'];assert abs(fx-256)<=2 and abs(fy-192)<=2
                needed.update({f'QA_MOUSE {flags} {fx} {fy}' for flags in (36864,4096)})
                ui=json.loads(panels[0].read_text('utf8'));assert ui['loopbackOnly'] and ui['sameCanvasRect'] and ui['toolbarCssPixels']<=32.01 and abs(ui['hiddenToolbarCssPixels'])<.01 and len(ui['checks'])>=12
                rec.update(checkedFitPixel=[fx,fy],checkedNativePixel=[256,192],diagnostics=ui['checks'],toolbarCssPixels=ui['toolbarCssPixels'],hiddenToolbarCssPixels=ui['hiddenToolbarCssPixels'])
                if not needed<=found:raise RuntimeError('peer input mismatch; missing '+str(sorted(needed-found))+'; observed mouse '+str(sorted(v for v in found if v.startswith('QA_MOUSE'))[:10]))
                if 'QA_SCANCODE 1 0' in found or 'QA_SCANCODE 1 32768' in found:raise RuntimeError('dismissing diagnostics leaked Escape to RDP')
                rec.update(certificate_matches_fixture=True,frame=[1024,768],sessions=2,server_input=sorted(found))
            elif kind=='rdp-remember-ui':
                reports=list(out.glob('run-*/rdp-remember.json'))
                if len(reports)!=1:raise ValueError('missing isolated sign-in storage report')
                storage=json.loads(reports[0].read_text(encoding='utf8'))
                if not (storage['passed'] and storage['authenticated']==6 and storage['repeatLoginWithoutTyping'] and storage['namedAccountWorkedInAnotherSession'] and storage['accountConfirmations']==1 and storage['rejected']==1 and storage['prompts']==1 and storage['cleartextAbsent'] and storage['duplicateAtomic']):raise ValueError('sign-in storage evidence incomplete')
                rec.update(certificate_matches_fixture=True,frame=[1024,768],authenticated=6,rejected=1,repeatLoginWithoutTyping=True,namedAccountWorkedInAnotherSession=True,cleartextAbsent=True,duplicateAtomic=True)
            else:rec.update(firstCertificateDeclined=True,changedPinBlocked=True)
            rec['passed']=True
        finally:
            if sv.poll() is None:sv.kill()
            sv.wait(5)


def main():
    cli=argparse.ArgumentParser(description=__doc__);group=cli.add_mutually_exclusive_group()
    for mode in ('cert-ui','input-ui','remember-ui','wrong-password'):group.add_argument('--'+mode,action='store_const',const=mode,dest='mode')
    cli.set_defaults(mode='native');cli.add_argument('--peer',type=Path,required=True);cli.add_argument('--openssl',type=Path,required=True);cli.add_argument('--icon',type=Path,required=True)
    cli.add_argument('--runtime',type=Path,default=ROOT/'native/rdp/win32-x64');cli.add_argument('--main',type=Path,default=ROOT/'dist-electron/main.js');cli.add_argument('--output',type=Path,default=ROOT/'artifacts/rdp-loopback');args=cli.parse_args()
    args.output.mkdir(parents=True,exist_ok=True);out=Path(tempfile.mkdtemp(prefix='run-',dir=args.output));print('QA_RESULTS',out)
    proof={'mode':args.mode,'endpoint':'127.0.0.1','passed':False,'packets':[],'certificate_matches_fixture':False}
    with tempfile.TemporaryDirectory(prefix='portico-fixture-',dir=os.environ.get('TMPDIR')) as tmp:
        try:run(args,Path(tmp),out,proof)
        except Exception as exc:proof.update(passed=False,error=str(exc)[:300])
    (out/'rdp-loopback.json').write_text(json.dumps(proof,ensure_ascii=False,indent=2),encoding='utf8');print('RDP_FIXTURE',args.mode,proof['passed'],proof.get('error',''));return int(not proof['passed'])

if __name__=='__main__':sys.exit(main())
