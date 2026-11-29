"""QA with an isolated loopback-only FreeRDP sample peer; no OS accounts."""
import subprocess as sp,os,pathlib as p,tempfile,secrets,time,socket,shutil,struct,threading
r=p.Path(__file__).resolve().parents[2];sdk=r/'artifacts/rdp-sdk';bin=r/'native/rdp/win32-x64';base=p.Path.home()/'AppData/Local/hermes/cache/scratch';
with tempfile.TemporaryDirectory(dir=base) as tmp:
 d=p.Path(tmp);pw=secrets.token_hex(18);user='fixture';import ctypes;out=ctypes.create_string_buffer(16);raw=pw.encode('utf-16le');rc=ctypes.windll.advapi32.SystemFunction007;from ctypes import wintypes;us=type('US',(ctypes.Structure,),{'_fields_':[('Length',ctypes.c_ushort),('Max',ctypes.c_ushort),('Buf',ctypes.c_void_p)]});buf=ctypes.create_string_buffer(raw);u=us(len(raw),len(raw),ctypes.addressof(buf));assert rc(ctypes.byref(u),out)==0;nt=out.raw.hex();(d/'qa.sam').write_text(user+':::'+nt+':\n');sp.run(['openssl','req','-new','-x509','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.crt','-subj','/CN=localhost','-days','1'],cwd=d,capture_output=True,check=True);shutil.copyfile(sdk/'qa-server/test_icon.bmp',d/'test_icon.bmp');s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();env={**os.environ,'PATH':os.pathsep.join(map(str,[sdk/'unpacked/mingw64/bin',bin,p.Path('C:/msys64/mingw64/bin'),p.Path('C:/Windows/System32')])),'WLOG_LEVEL':'DEBUG','WINPR_NATIVE_SSPI':'0','OPENSSL_MODULES':str(bin/'ossl-modules')};log=open(d/'server.log','wb');sv=sp.Popen([sdk/'qa-server/qa.exe','--port='+str(port)],cwd=d,env=env,stdout=log,stderr=log);time.sleep(.6)
 try:
  assert sv.poll() is None,sv.returncode
  if '--cert-ui' in __import__('sys').argv:
   sp.run(['node','node_modules/electron/cli.js','scripts/security-qa/rdp-cert-ui.cjs',str(port)],cwd=r,check=True,timeout=35);raise SystemExit(0)
  cli=sp.Popen([bin/'portico-rdp.exe'],cwd=d,env={**env,'PATH':'C:/Windows/System32','WLOG_LEVEL':'WARN','WINPR_NATIVE_SSPI':'1'},stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.PIPE);timer=threading.Timer(24,cli.kill);timer.start()
  try:
   def put(b):cli.stdin.write(b);cli.stdin.flush()
   put(b''.join(struct.pack('<I',len(x))+x for x in [b'127.0.0.1',user.encode(),b'',pw.encode()])+struct.pack('<III',port,1024,768));seen=[]
   while True:
    hdr=cli.stdout.read(8)
    if len(hdr)!=8:raise RuntimeError('early disconnect: '+str(cli.poll()))
    t,n=struct.unpack('<II',hdr);v=cli.stdout.read(n);seen.append(t);print('RDP packet',t,n,flush=True)
    if t==3:put(b'\1')
    elif t==1:put(struct.pack('<III',1,0,0))
    elif t==2:raise RuntimeError('FreeRDP error '+hex(struct.unpack('<I',v)[0]))
    elif t==4:
     assert struct.unpack('<II',v[:8])==(1024,768);put(struct.pack('<III',3,1,30)+struct.pack('<III',3,0,30));time.sleep(.35);assert b'QA_INPUT 30' in (d/'server.log').read_bytes();assert 3 in seen and 1 in seen;print('PASS NLA certificate desktop+input');break
  finally:
   cli.kill();timer.cancel();_,err=cli.communicate();print(err.decode(errors='replace')[-1700:])
 finally:
  sv.kill();sv.wait();log.close();print('\n'.join(l for l in (d/'server.log').read_bytes().decode(errors='replace').splitlines() if any(k in l for k in ['credssp','negotiate','mech','SSPI','NTLM','SEC_E','package','Package']))[-5000:])
