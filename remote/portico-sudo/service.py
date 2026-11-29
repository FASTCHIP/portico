#!/usr/bin/python3 -I
"""Root socket-activated Debian helper. No network listener, user-selected commands, or command output in protocol."""
import grp, hashlib, json, os, pathlib, pwd, re, resource, secrets, select, signal, socket, ssl, stat, struct, subprocess, sys, time
P=pathlib.Path
ETC=P('/etc/portico-sudo'); RUN=P('/run/portico-asks'); ASK='/usr/local/libexec/portico-askpass'
ACTIONS={'sudo.uid':('/usr/bin/id','-u'),'sudo.sshd_config_check':('/usr/sbin/sshd','-t')}

def trusted(p):
 st=p.stat();return st.st_uid==0 and not st.st_mode & 0o022 and stat.S_ISREG(st.st_mode)

def policy_stamp():
 # Enrol local Debian pam_unix with its actual sudo policy, never install a weaker PAM stack. Reject MFA or custom auth modules.
 def lines(p): return [' '.join(l.split('#',1)[0].split()) for l in p.read_text().splitlines() if l.split('#',1)[0].strip()]
 sudo=lines(P('/etc/pam.d/sudo'));inc=[l for l in sudo if l.startswith('@') or l.startswith('auth ') or l.startswith('-auth ')];
 if len(inc)!=len(set(inc)) or set(inc) not in ({'@include common-auth','@include common-account','@include common-session-noninteractive'},{'@include common-auth','@include common-account','@include common-session'}):raise ValueError()
 if any(l not in (*inc,'session required pam_limits.so') for l in sudo):raise ValueError()
 if lines(P('/etc/pam.d/common-account'))!=['account [success=1 new_authtok_reqd=done default=ignore] pam_unix.so','account requisite pam_deny.so','account required pam_permit.so']:raise ValueError()
 ses='common-session-noninteractive' if '@include common-session-noninteractive' in inc else 'common-session'
 session=lines(P('/etc/pam.d')/ses)
 if session[:4]!=['session [default=1] pam_permit.so','session requisite pam_deny.so','session required pam_permit.so','session required pam_unix.so'] or session[4:] not in ([],['session optional pam_systemd.so']):raise ValueError()
 common=lines(P('/etc/pam.d/common-auth'))
 if len(common) not in (3,4) or common[0] not in ('auth [success=1 default=ignore] pam_unix.so','auth [success=1 default=ignore] pam_unix.so nullok') or common[1:3]!=['auth requisite pam_deny.so','auth required pam_permit.so'] or common[3:] not in ([],['auth optional pam_cap.so']):raise ValueError()
 # Refuse alternate sudo policy/PAM plugins, external includes or remote sudoers databases.
 if (P('/etc/sudo.conf').exists() and lines(P('/etc/sudo.conf'))) or any(l.startswith('sudoers:') and l!='sudoers: files' for l in lines(P('/etc/nsswitch.conf'))):raise ValueError()
 for src in [P('/etc/sudoers'),*P('/etc/sudoers.d').glob('*')]:
  if not src.is_file():continue
  for ln in src.read_text().splitlines():
   ln=ln.strip();low=ln.lower()
   if re.match(r'^[@#]include',low) and ln not in ('@includedir /etc/sudoers.d','#includedir /etc/sudoers.d'):raise ValueError()
   if low.startswith('defaults') and (ln.endswith(chr(92)) or re.search(r'\b(pam_\w+|rootpw|targetpw|runaspw|passprompt\w*|exempt_group)\b',low)):raise ValueError()
 h=hashlib.sha256();files=sorted({p for dir in ['/etc/pam.d','/etc/sudoers.d'] for p in P(dir).glob('*') if p.is_file()}|{p for p in map(P,['/etc/sudoers','/etc/sudo.conf','/etc/pam.conf','/etc/nsswitch.conf']) if p.is_file()});
 for p in files:
  if not trusted(p) or p.stat().st_size>1024*1024:raise ValueError()
  h.update(os.fsencode(p));h.update(b'\x00');h.update(hashlib.sha256(p.read_bytes()).digest());
 return h.hexdigest()

def read_exact(s,n):
 b=bytearray(n);view=memoryview(b)
 while view:
  got=s.recv_into(view)
  if not got:raise EOFError()
  view=view[got:]
 return b

def peer(s):return struct.unpack('3i',s.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
def operation(t,uid,name,nonce):
 user=pwd.getpwuid(uid);groups=os.getgrouplist(user.pw_name,user.pw_gid)
 if uid<1000 or uid==65534 or grp.getgrnam('portico-ops').gr_gid not in groups:raise ValueError()
 if not trusted(ETC/'policy.sha256') or not secrets.compare_digest(policy_stamp(),(ETC/'policy.sha256').read_text().strip()):raise ValueError()
 # The privileged service never runs the requested diagnostic itself. sudo receives the real SSH user's UID and groups.
 env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C','HOME':user.pw_dir,'USER':user.pw_name,'LOGNAME':user.pw_name,'SUDO_ASKPASS':ASK}
 args=['/usr/bin/sudo','-A','-N','-u','root','--',*ACTIONS[name]]
 p=subprocess.Popen(args,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,user=uid,group=user.pw_gid,extra_groups=groups,cwd='/',env=env,start_new_session=True,close_fds=True)
 addr=RUN/str(p.pid);asked=False
 try:
  with socket.socket(socket.AF_UNIX) as ask:
   ask.bind(str(addr));os.chown(addr,uid,user.pw_gid);os.chmod(addr,0o600);ask.listen(1);deadline=time.monotonic()+12
   while p.poll() is None:
    if time.monotonic()>deadline:raise TimeoutError()
    rd,_,_=select.select([ask,t],[],[],.06)
    if t in rd:raise EOFError() # no unsolicited bytes (or disconnected client)
    if ask not in rd:continue
    with ask.accept()[0] as c:
     pid,who,_=peer(c);status=P('/proc',str(pid),'status').read_text();pp=re.search(r'^PPid:\s*(\d+)$',status,re.M)
     if asked or who!=uid or not pp or int(pp[1])!=p.pid or os.path.realpath('/proc/%d/exe'%p.pid)!='/usr/bin/sudo':raise ValueError()
     asked=True;t.sendall(('NEED '+nonce+'\n').encode());size=int.from_bytes(read_exact(t,2),'big');
     if not 0<size<=480:raise ValueError()
     value=read_exact(t,size)
     try:
      if any(x in value for x in (0,10,13)):raise ValueError()
      c.sendall(value);c.shutdown(socket.SHUT_WR)
     finally:value[:]=b'\0'*len(value)
  out=p.stdout.read(256);return p.returncode==0 and (out==b'0\n' if name=='sudo.uid' else out==b'')
 finally:
  if p.poll() is None:
   try:os.killpg(p.pid,signal.SIGKILL)
   except ProcessLookupError:pass
   p.wait(timeout=2)
  p.stdout.close();addr.unlink(missing_ok=True)

def serve():
 resource.setrlimit(resource.RLIMIT_CORE,(0,0));signal.alarm(20);base=socket.fromfd(0,socket.AF_UNIX,socket.SOCK_STREAM);_,uid,_=peer(base);base.settimeout(12)
 ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);ctx.minimum_version=ssl.TLSVersion.TLSv1_3;ctx.maximum_version=ssl.TLSVersion.TLSv1_3;ctx.set_alpn_protocols(['portico-sudo/1']);ctx.num_tickets=0;ctx.load_cert_chain(ETC/'helper.crt',ETC/'helper.key')
 with ctx.wrap_socket(base,server_side=True) as t:
  if t.selected_alpn_protocol()!='portico-sudo/1':return
  line=bytearray()
  while len(line)<230:
   b=read_exact(t,1)
   if b==b'\n':break
   line.extend(b)
  else:return
  obj=json.loads(line);nonce=obj.get('nonce');name=obj.get('action');
  if set(obj)!={'v','nonce','action'} or obj['v']!=1 or not isinstance(nonce,str) or not re.fullmatch('[0-9a-f]{48}',nonce) or name not in ACTIONS:return
  try:ok=operation(t,uid,name,nonce)
  except Exception:ok=False
  t.sendall((('OK ' if ok else 'DENY ')+nonce+'\n').encode())

if __name__=='__main__':
 try:
  if sys.argv[1:]==['--enroll-local-password-policy'] and os.geteuid()==0:
   stamp=policy_stamp();f=ETC/'policy.sha256';f.write_text(stamp+'\n');os.chmod(f,0o600)
  elif len(sys.argv)==1:serve()
  else:sys.exit(1)
 except Exception:sys.exit(1)
