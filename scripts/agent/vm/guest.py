from pathlib import Path
import os,sys,subprocess as sp,io,secrets,base64,json,socket,shutil,time
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization as sz
D=Path(os.environ['PORTICO_QA_GUEST']).resolve();assert D.parent==(Path.home()/'AppData/Local/hermes/cache/scratch').resolve() and D.name.startswith('portico-agent-');sys.path.insert(0,str(D/'pydeps'));import pycdlib
q=D/'qemu';seed=D/'seed.iso';info=D/'fixture-private.json';assert not info.exists();name='pqa'+secrets.token_hex(5);pw=secrets.token_hex(26);admin=D/'qa-key';pins=D/'qa-known';
def keys():
 k=Ed25519PrivateKey.generate();return k.private_bytes(sz.Encoding.PEM,sz.PrivateFormat.OpenSSH,sz.NoEncryption()).decode(),k.public_key().public_bytes(sz.Encoding.OpenSSH,sz.PublicFormat.OpenSSH).decode()
sk,pk=keys();host,hpub=keys();admin.write_bytes(sk.encode('ascii'));s=socket.socket();s.bind(('127.0.0.1',0));port=s.getsockname()[1];s.close();pins.write_text(f'[127.0.0.1]:{port} {hpub}\n',encoding='ascii');h=sp.run(['openssl','passwd','-6','-stdin'],input=(pw+'\n').encode(),capture_output=True,check=True).stdout.decode('ascii').strip(); assert h.startswith('$6$')
cloud={'disable_root':False,'ssh_pwauth':True,'ssh_keys':{'ed25519_private':host,'ed25519_public':hpub},'groups':['portico-ops'],'users':[{'name':'root','ssh_authorized_keys':[pk]},{'name':name,'lock_passwd':False,'passwd':h,'shell':'/bin/sh','groups':['portico-ops']}],'write_files':[{'path':'/etc/ssh/sshd_config.d/01-portico-qa.conf','permissions':'0644','content':'PermitRootLogin prohibit-password\nPasswordAuthentication yes\nAllowStreamLocalForwarding local\n'},{'path':'/etc/sudoers.d/portico-qa','permissions':'0440','content':f'{name} ALL=(root) PASSWD: /usr/bin/id -u, /usr/sbin/sshd -t\n'}],'runcmd':[['systemctl','restart','ssh'],['touch','/run/portico-qa-ready']]}
iso=pycdlib.PyCdlib();iso.new(interchange_level=3,vol_ident='CIDATA',rock_ridge='1.09',joliet=3)
for fn,payload in {'user-data':'#cloud-config\n'+json.dumps(cloud),'meta-data':'instance-id: portico-'+secrets.token_hex(6)+'\nlocal-hostname: portico-test\n'}.items():
 data=payload.encode();iso.add_fp(io.BytesIO(data),len(data),iso_path='/'+fn.upper().replace('-','_')+';1',rr_name=fn,joliet_path='/'+fn)
iso.write(str(seed));iso.close();info.write_text(json.dumps({'host':'127.0.0.1','port':port,'user':name,'password':pw,'key':hpub.split()[1]}));
img=D/'qa-overlay.qcow2';sp.run([str(q/'qemu-img.exe'),'create','-q','-f','qcow2','-F','qcow2','-b',str(D/'debian-12-genericcloud-amd64.qcow2'),str(img)],check=True)
args=[str(q/'qemu-system-x86_64.exe'),'-L',str(q/'share'),'-machine','q35,accel=tcg','-cpu','max','-smp','2','-m','768','-display','none','-monitor','none','-no-reboot','-serial','file:'+str(D/'serial.log'),'-drive','file='+str(img)+',if=virtio','-drive','file='+str(seed)+',if=virtio,format=raw,readonly=on','-netdev','user,id=n0,restrict=on,hostfwd=tcp:127.0.0.1:'+str(port)+'-:22','-device','virtio-net-pci,netdev=n0'];print('isolated guest, loopback port',port,flush=True);raise SystemExit(sp.run(args).returncode)
