"""Build portable Windows archive and Linux RPM using only staged application resources."""
import json,os,shutil,subprocess as sp,zipfile,hashlib,stat,sys
from pathlib import Path as P
root=P(__file__).resolve().parents[1];D=P(sys.argv[1]).resolve();out=root/'artifacts/ru-import';out.mkdir(exist_ok=True);runtime=root/'node_modules/electron';ver=json.loads((runtime/'package.json').read_text())['version']; deps=D/'linuxdeps/node_modules';seven=P('C:/Program Files/7-Zip/7z.exe');nfpm=P(sys.argv[2]);assert (deps/'@lydell/node-pty-linux-x64/prebuilds/linux-x64/pty.node').read_bytes()[:4]==b'\x7fELF';linuxzip=D/f'electron-v{ver}-linux-x64.zip';assert hashlib.sha256(linuxzip.read_bytes()).hexdigest()==json.loads((runtime/'checksums.json').read_text())[linuxzip.name];
# Never ship a release that silently drops its embedded transport.
targets={'win':['win'],'linux':['linux'],'all':['win','linux']}[sys.argv[3] if len(sys.argv)>3 else 'all'];meta=json.loads((root/'package.json').read_text());label=meta['version']+'-'+meta['buildRelease']
for plat in targets:
 platform,exe=('win32','portico-rdp.exe') if plat=='win' else ('linux','portico-rdp')
 if not (root/'native/rdp'/(platform+'-x64')/exe).is_file():raise SystemExit('Missing embedded RDP runtime: '+platform)
for plat in targets:
 base=D/('stage-'+label+'-'+plat);base.mkdir(exist_ok=False); modes={};links={}
 if plat=='win':shutil.copytree(runtime/'dist',base,dirs_exist_ok=True);(base/'electron.exe').rename(base/'Portico.exe')
 else:
  with zipfile.ZipFile(linuxzip) as z:
   for i in z.infolist():
    if i.is_dir():continue
    m=i.external_attr>>16
    if stat.S_ISLNK(m):links[i.filename]=z.read(i).decode();continue
    z.extract(i,base);modes[i.filename]=m&0o777
 (base/'resources/default_app.asar').unlink(missing_ok=True);app=base/'resources/app';app.mkdir(parents=True,exist_ok=True);meta=json.loads((root/'package.json').read_text());(app/'package.json').write_text(json.dumps({k:meta[k] for k in ['name','productName','version','description','main','author','license','buildRelease']}));
 (app/'native/rdp').mkdir(parents=True,exist_ok=True);shutil.copyfile(root/'native/rdp/host-metrics.ps1',app/'native/rdp/host-metrics.ps1');
 platform='win32' if plat=='win' else 'linux';shutil.copytree(root/'native/rdp'/(platform+'-x64'),app/'native/rdp'/(platform+'-x64'));
 for d in ['dist','dist-electron']:shutil.copytree(root/d,app/d)
 nm=app/'node_modules';shutil.copytree(deps,nm,ignore=shutil.ignore_patterns('.bin','.package-lock.json','*.cmd','*.ps1'))
 if plat=='win':
  shutil.rmtree(nm/'node-pty');shutil.rmtree(nm/'@lydell');shutil.copytree(root/'node_modules/node-pty',nm/'node-pty',ignore=shutil.ignore_patterns('build','deps','src','third_party','darwin-*','win32-arm64'))
  assert list((nm/'node-pty/prebuilds/win32-x64').glob('*.node'))
 # Combine the renderer inventory with the packages actually staged for this OS.
 from importlib.util import spec_from_file_location,module_from_spec
 specpkg=spec_from_file_location('pkg_notices',root/'scripts/package_notices.py');mod=module_from_spec(specpkg);specpkg.loader.exec_module(mod);mod.collect(app,nm);shutil.copyfile(root/'LICENSE',app/'LICENSE');
 if plat=='win':
  f=out/f'Portico-{label}-windows-x64.zip' ;sp.run([str(seven),'a','-tzip','-mx=3',str(f),'.'],cwd=base,stdout=sp.DEVNULL,check=True);sp.run([str(seven),'t',str(f)],stdout=sp.DEVNULL,check=True);continue
 contents=[]
 for p in base.rglob('*'):
  if not p.is_file():continue
  rel=p.relative_to(base).as_posix();mode=0o755 if rel.endswith('/linux-x64/portico-rdp') else (modes.get(rel,0o644) or 0o644);contents.append({'src':str(p),'dst':'/opt/portico/'+rel,'file_info':{'mode':mode}})
 for rel,dest in links.items():contents.append({'src':dest,'dst':'/opt/portico/'+rel,'type':'symlink'})
 launcher=D/'portico-launcher';launcher.write_bytes(b'#!/bin/sh\nexec /opt/portico/electron "$@"\n');contents.append({'src':str(launcher),'dst':'/usr/bin/portico','file_info':{'mode':493}})
 desk=D/'portico.desktop';desk.write_bytes(b'[Desktop Entry]\nName=Portico\nType=Application\nExec=/usr/bin/portico\nTerminal=false\nCategories=Network;System;\n');contents.append({'src':str(desk),'dst':'/usr/share/applications/portico.desktop'});
 cfg={'name':'portico','version':'0.1.0','release':meta['buildRelease'],'arch':'amd64','platform':'linux','maintainer':'fastchip','description':'Portico SSH terminal and human-approved tasks','license':'MIT AND LicenseRef-Bundled-Third-Party','depends':['gtk3','nss','alsa-lib','libX11','libxkbcommon','mesa-libgbm','at-spi2-core','libdrm','nodejs >= 22'],'contents':contents};spec=D/'nfpm.json';spec.write_text(json.dumps(cfg));sp.run([str(nfpm),'package','-f',str(spec),'-p','rpm','-t',str(out/f'portico-{label}.x86_64.rpm')],check=True)
print('packages created',flush=True)
