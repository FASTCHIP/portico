from pathlib import Path
import subprocess as sp,sys,json,os,time,tarfile,io
D=Path(os.environ['PORTICO_QA_GUEST']).resolve();assert D.parent==(Path.home()/'AppData/Local/hermes/cache/scratch').resolve() and D.name.startswith('portico-agent-');info=json.loads((D/'fixture-private.json').read_text());assert info['host']=='127.0.0.1';port=info['port'];q='root@127.0.0.1';empty=D/'ssh-empty.conf';empty.touch();args=['ssh','-T','-F',empty.as_posix(),'-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','ConnectTimeout=4','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+(D/'qa-known').as_posix(),'-o','GlobalKnownHostsFile='+empty.as_posix(),'-i',(D/'qa-key').as_posix(),'-p',str(port),q];
def ssh(c,stdin=None):return sp.run(args+[c],input=stdin,capture_output=True,timeout=40)
if __name__=='__main__':
 for _ in range(30):
  r=ssh('test -e /run/portico-qa-ready')
  if r.returncode==0 and ssh('hostname').stdout.strip()==b'portico-test':break
  time.sleep(1)
 else:print('no ready guest',r.returncode,r.stderr.decode(errors='replace')[:300]);raise SystemExit(1)
 print('READY',flush=True)
 src=Path(__file__).resolve().parents[3]/'remote/portico-sudo';buf=io.BytesIO()
 with tarfile.open(fileobj=buf,mode='w') as ar:
  for x in src.iterdir():
   if x.is_file() and x.suffix in {'.sh','.py','.service','.socket'}:
    b=x.read_bytes().replace(b'\r\n',b'\n');i=tarfile.TarInfo(x.name);i.size=len(b);i.mode=0o755;ar.addfile(i,io.BytesIO(b))
 r=ssh('install -d -m 0700 /root/qa-src && tar -xf - -C /root/qa-src && sh /root/qa-src/install.sh',buf.getvalue());print('install',r.returncode,r.stdout.decode(errors='replace')[:200],r.stderr.decode(errors='replace')[-600:]);
 if r.returncode:
  print(ssh('cat /etc/pam.d/sudo /etc/pam.d/common-auth').stdout.decode()[-5000:]);raise SystemExit(1)
 r=ssh('cat /etc/portico-sudo/helper.crt');r.check_returncode();(D/'helper.crt').write_bytes(r.stdout);r=ssh('systemctl is-active portico-sudo.socket; sudo --version | head -1; cat /etc/debian_version');print(r.stdout.decode());
