"""Exercise the stock portable EXE against a locally compiled, loopback-only scrolling grid.
Requires a MinGW-w64 GCC and the locally staged FreeRDP 3 test SDK. Never uses OS accounts.
"""
import argparse, datetime, hashlib, importlib.util, json, os, re, secrets, shutil, socket, ssl
import subprocess as sp
import sys, tempfile, time
from pathlib import Path
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
spec=importlib.util.spec_from_file_location('fixture',HERE/'rdp-loopback.py'); fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)

def run(a,out,box,proof):
    if os.name!='nt' or not __debug__: raise ValueError('Windows with assertions required')
    app=a.portable.resolve(strict=True); sdk=a.sdk.resolve(strict=True); gcc=a.gcc.resolve(strict=True)
    rt=app/'resources/app/native/rdp/win32-x64'
    fixture.verify_runtime(rt,ROOT/'native/rdp/runtime-lock.win32-x64.json')
    pinned={'bin/openssl.exe':'a4d021f6be829c4f95e0047d39a8e6c68c7ef3bd4adaed0b3a83388fda83723b','bin/libfreerdp3.dll':'545e807fc42261a4487760ee3c9663d1dc3db34295cde4bbbf2c1f8aa504d3f8','bin/libwinpr3.dll':'8ab0429f9a89738cb3968c7653942a4299927df353f65b7a0ef118ef476de7c9','bin/libcrypto-3-x64.dll':'4d2e724eb852f78ec0adbd1b7265325f79f503c9572658a26434f27f0cedb051','bin/libssl-3-x64.dll':'b0aaaab67558716ea8cb03516d0e83ab92d1c0e3ddfc774c466032053f8b2331','lib/ossl-modules/legacy.dll':'bbe224df64e6c834c2df4a4505d0af3826b951d78a93cff4429d2dd6ae41ae44'}
    for rel,h in pinned.items():
        if hashlib.sha256((sdk/rel).read_bytes()).hexdigest()!=h:raise ValueError('test SDK changed: '+rel)
    node=Path(shutil.which('node')).resolve(); sys32=Path(os.environ['SystemRoot'])/'System32'
    env={k:v for k,v in os.environ.items() if k.upper() in {'SYSTEMROOT','SYSTEMDRIVE','WINDIR','OS','COMSPEC','PATHEXT','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','PROGRAMDATA','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE'}}
    d=box/'server';d.mkdir();home=box/'home';roam=home/'AppData/Roaming';local=home/'AppData/Local';roam.mkdir(parents=True);local.mkdir(parents=True)
    env.update(TEMP=str(box),TMP=str(box),TMPDIR=str(box),HOME=str(home),USERPROFILE=str(home),HOMEDRIVE=home.drive,HOMEPATH=str(home)[len(home.drive):],APPDATA=str(roam),LOCALAPPDATA=str(local),XDG_CONFIG_HOME=str(roam),XDG_CACHE_HOME=str(local),XDG_DATA_HOME=str(local))
    peer=box/'wheel-peer.exe';cc=[gcc,'-std=c17','-D__STDC_NO_THREADS__=1','-Werror=implicit-function-declaration','-O2','-s','-Wl,--no-insert-timestamp','-I'+str(sdk/'include/freerdp3'),'-I'+str(sdk/'include/winpr3'),'-L'+str(sdk/'lib'),HERE/'wheel-peer.c','-o',peer,'-lfreerdp3','-lwinpr3','-lws2_32']
    compiled=sp.run(cc,cwd=box,capture_output=True,timeout=40,env={**env,'PATH':os.pathsep.join(map(str,[gcc.parent,sys32]))});(out/'build.log').write_bytes(compiled.stderr);compiled.check_returncode()
    proof['testPeerSha256']=hashlib.sha256(peer.read_bytes()).hexdigest()
    server_env={**env,'PATH':os.pathsep.join(map(str,[sdk/'bin',rt,sys32])),'OPENSSL_MODULES':str(sdk/'lib/ossl-modules'),'WINPR_NATIVE_SSPI':'0','WLOG_LEVEL':'WARN'}
    cfg=d/'openssl.cnf';cfg.write_text('openssl_conf=init\n[init]\nproviders=providers\n[providers]\ndefault=default_on\nlegacy=legacy_on\n[default_on]\nactivate=1\n[legacy_on]\nactivate=1\n[req]\ndistinguished_name=dn\n[dn]\n','ascii');server_env['OPENSSL_CONF']=str(cfg)
    sp.run([sdk/'bin/openssl.exe','req','-new','-newkey','rsa:2048','-x509','-nodes','-keyout','server.key','-out','server.crt','-subj','/CN=localhost','-days','1','-config',cfg],cwd=d,env=server_env,capture_output=True,check=True,timeout=15)
    der=ssl.PEM_cert_to_DER_cert((d/'server.crt').read_text('ascii'));pw=secrets.token_hex(20);fixture.synthetic_account('fixture',pw,d)
    with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    log=d/'server.log'
    # The packaged client core also exports the server listener. Test against the same pinned WinPR stack.
    peer_env={**server_env,'PATH':os.pathsep.join(map(str,[rt,sys32])),'OPENSSL_MODULES':str(rt/'ossl-modules')}
    with log.open('xb') as sl,sp.Popen([peer,str(port)],cwd=d,env=peer_env,stdout=sl,stderr=sl) as sv:
        try:
            for i in range(70):
                if 'QA_LISTEN 127.0.0.1' in log.read_text('utf8',errors='replace'):break
                if sv.poll() is not None:raise ValueError('grid peer quit during startup: '+str(sv.returncode))
                time.sleep(.05)
            else:raise ValueError('grid peer did not bind loopback')
            mode='baseline18' if a.baseline18 else 'fixed'
            msg=json.dumps(dict(host='127.0.0.1',port=port,user='fixture',password=pw,certSha256=hashlib.sha256(der).hexdigest())).encode()
            result=sp.run([node,HERE/'rdp-wheel-portable.cjs',app,out,mode],input=msg,cwd=ROOT,env={**env,'PATH':os.pathsep.join(map(str,[node.parent,sys32]))},capture_output=True,timeout=105)
        finally:
            if sv.poll() is None:sv.kill()
            sv.wait(5)
            # Keep protocol evidence, never the temporary password, SAM, TLS keys or unfiltered diagnostics.
            text=log.read_text('utf8',errors='replace');lines=[s for s in text.splitlines() if re.fullmatch(r'QA_(?:(?:SCROLL|MOUSE|SCANCODE|UNICODE|STAGE|STATE|LOGIN)(?: -?\d+)+|READY|LISTEN 127\.0\.0\.1)',s)];(out/'peer-events.txt').write_text('\n'.join(lines)+'\n','utf8')
            proof['peerErrors']=sorted(set(re.findall(r'(?:ERRCONNECT_|ERRINFO_)[A-Z_]+',text)));proof['peerLabels']=[m.group(1).strip()[:130] for m in re.finditer(r'\[(?:ERROR|WARN)\].*?\]: (.*)',text) if not re.search(r'(?:passw|hash|secret|sam|ntlmssp|[0-9A-Fa-f]{24,})',m.group(1),re.I)][-10:];proof['peerExit']=sv.returncode
    wheels=[list(map(int,s.split()[1:])) for s in lines if s.startswith('QA_SCROLL ')]
    proof['serverScroll']=wheels;proof['serverScrollCount']=len(wheels);proof['serverSessions']=lines.count('QA_READY')
    if result.returncode:raise ValueError(result.stderr.decode('utf8','replace').replace(pw,'[removed]')[-240:])
    ui=json.loads((out/'wheel-ui.json').read_text('utf8'));assert ui['ordinaryExe'] and ui['passed'] and ui['exitCode']==0
    if a.baseline18:
        assert len(wheels)==0 and len(ui['events'])==2 and ui['samples']==[[153,85,51]]*3 and proof['serverSessions']==1
    else:
        oracle={'up':(0x278,120),'down':(0x388,-120),'left':(0x588,-120),'right':(0x478,120)}
        expected=[[*oracle[v['delta']],*v['point'],v['row'],v['col']] for v in ui['expected']]
        assert len(expected)>=10 and wheels==expected,('peer wheel stream mismatch',wheels,expected)
        x,y=ui['checkedClick']; assert {f'QA_MOUSE 36864 {x} {y}',f'QA_MOUSE 4096 {x} {y}', 'QA_SCANCODE 80 256','QA_SCANCODE 80 33024'}<=set(lines),'uncorroborated ordinary pointer/key regression'
        proof['clickAndKeyVerified']=True
        required={'fit-down','fit-up','several','precise-a','precise-b','tilt-right','tilt-left','native-down','native-up','panel-local','toolbar-local','hidden-toolbar','new-session-first-notch'}
        assert ui['fullscreen'] in ('entered','not-entered');proof['fullscreen']=ui['fullscreen']
        if ui['fullscreen']=='entered':required.add('fullscreen-down')
        assert proof['serverSessions']==ui['sessions']==2 and required=={v['label'] for v in ui['events']}
    proof.update(passed=True,exitCode=ui['exitCode'],version=ui['version'],events=[x['label'] for x in ui['events']],remotePixels=ui['samples'])

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--portable',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--sdk',type=Path,required=True);p.add_argument('--gcc',type=Path,required=True);p.add_argument('--baseline18',action='store_true');a=p.parse_args();a.output.mkdir(exist_ok=True,parents=True);out=Path(tempfile.mkdtemp(prefix='run-',dir=a.output));q={'passed':False,'endpoint':'127.0.0.1','mode':'baseline18' if a.baseline18 else 'fixed'}
    with tempfile.TemporaryDirectory(prefix='wheel-fixture-',dir=os.environ['TMPDIR']) as d:
        try:run(a,out,Path(d),q)
        except Exception as e:q['error']=(str(e) or type(e).__name__)[:650]
    (out/'wheel-proof.json').write_text(json.dumps(q,ensure_ascii=False,indent=2),'utf8');print('WHEEL_FIXTURE',q['mode'],q['passed'],q.get('serverScrollCount','-'),out,q.get('error',''));return int(not q['passed'])
if __name__=='__main__':sys.exit(main())
