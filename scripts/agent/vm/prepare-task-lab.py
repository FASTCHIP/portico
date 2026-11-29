from pathlib import Path
import os,shutil,urllib.request as u,hashlib,subprocess as sp,concurrent.futures as cf,sys,zipfile,io,json
D=Path(os.environ['PORTICO_QA_GUEST']);assert D.name.startswith('portico-agent-') and D.parent.resolve()==(Path.home()/'AppData/Local/hermes/cache/scratch').resolve();D.mkdir(exist_ok=True)
def get(a):
 base,f,sumfile=a;lines=u.urlopen(base+sumfile,timeout=30).read().decode().splitlines();h=next(l.split()[0] for l in lines if f in l);p=D/f
 with u.urlopen(base+f,timeout=80) as r,p.open('wb') as w:shutil.copyfileobj(r,w)
 with p.open('rb') as fp:assert hashlib.file_digest(fp,'sha512').hexdigest()==h
 if f.endswith('.exe'):sp.run(['C:/Program Files/7-Zip/7z.exe','x',str(p),'-o'+str(D/'qemu'),'-y'],stdout=sp.DEVNULL,check=True)
with cf.ThreadPoolExecutor() as t:list(t.map(get,[('https://qemu.weilnetz.de/w64/','qemu-w64-setup-20260811.exe','qemu-w64-setup-20260811.sha512'),('https://cloud.debian.org/images/cloud/bookworm/latest/','debian-12-genericcloud-amd64.qcow2','SHA512SUMS')]))
j=json.load(u.urlopen('https://pypi.org/pypi/pycdlib/json',timeout=12));a=next(x for x in j['urls'] if x['filename'].endswith('.whl'));b=u.urlopen(a['url'],timeout=30).read();assert hashlib.sha256(b).hexdigest()==a['digests']['sha256'];zipfile.ZipFile(io.BytesIO(b)).extractall(D/'pydeps');sp.run([sys.executable,str(Path(__file__).with_name('guest.py'))],check=True)
