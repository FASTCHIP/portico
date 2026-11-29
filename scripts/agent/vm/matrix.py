"""Orchestrate disposable VM acceptance. NEVER import user profiles or accept arbitrary hosts."""
from provision import D,ssh,info
from pathlib import Path
import json,re,subprocess as sp,os
project=Path(__file__).resolve().parents[3];out=project/'artifacts/agent-mcp/sudo-matrix.json'; user=info['user'];assert re.fullmatch(r'pqa[0-9a-f]{10}',user)
def cmd(s,inp=None):
 r=ssh(s,inp);assert r.returncode==0,(s.split()[0],r.returncode);return r.stdout
assert cmd('test -f /run/portico-qa-ready && hostname').strip()==b'portico-test';cases=[]
def rule(mode,defaults=''):
 text=(defaults+'\n' if defaults else '')+user+' ALL=(root) '+mode+': /usr/bin/id -u, /usr/sbin/sshd -t\n';cmd('cp /dev/null /root/portico-candidate; chmod 0440 /root/portico-candidate && /bin/cat > /root/portico-candidate && /usr/sbin/visudo -cf /root/portico-candidate >/dev/null && /usr/bin/install -o root -g root -m 0440 /root/portico-candidate /etc/sudoers.d/portico-qa && /usr/local/libexec/portico-sudo-service --enroll-local-password-policy',text.encode())
def check(name,ok,reads):
 r=sp.run(['node','scripts/agent/helper-matrix.cjs',str(D),name],cwd=project,capture_output=True,timeout=35,check=True);v=json.loads(r.stdout);v['passed']=v['ok']==ok and v['reads']==reads;cases.append(v);print(name,v,flush=True);return v['passed']
try:
 sp.run(['openssl','req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-noenc','-days','1','-subj','/CN=portico-sudo.invalid','-addext','subjectAltName=DNS:portico-sudo.invalid','-keyout',str(D/'other.key'),'-out',str(D/'other.crt')],check=True,capture_output=True)
 rule('PASSWD');check('cold_password',True,1);check('wrong_password',False,1);check('wrong_pin',False,0);check('cancel',False,1)
 rule('NOPASSWD');check('nopass',True,0);check('direct_nopass',True,0)
 rule('PASSWD','Defaults:'+user+' timestamp_type=global,timestamp_timeout=2');cmd('/usr/sbin/runuser -u '+user+' -- /usr/bin/sudo -S -p "" -v',(info['password']+'\n').encode());check('cached',True,0);cmd('/usr/sbin/runuser -u '+user+' -- /usr/bin/sudo -K')
 rule('PASSWD','Defaults:'+user+' requiretty');check('require_tty',False,0)
 rule('PASSWD');cmd('/usr/bin/cp -p /etc/pam.d/sudo /root/portico-qa-pam; /usr/bin/printf "auth required pam_google_authenticator.so\\n" >> /etc/pam.d/sudo');check('mfa_policy_changed',False,0);r=ssh('/usr/local/libexec/portico-sudo-service --enroll-local-password-policy');cases.append({'test':'MFA enrollment explicitly refused','passed':r.returncode!=0});print('MFA enroll refused',r.returncode!=0,flush=True)
finally:
 cmd('if test -f /root/portico-qa-pam; then mv /root/portico-qa-pam /etc/pam.d/sudo; fi');rule('PASSWD');out.write_text(json.dumps({'cases':cases,'passed':len(cases)==10 and all(x['passed'] for x in cases)},indent=2));
assert len(cases)==10 and all(x['passed'] for x in cases)
