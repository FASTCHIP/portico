"""Build portable Windows archive and Linux RPM using only staged application resources."""
import json,os,shutil,subprocess as sp,zipfile,hashlib,stat,sys
from pathlib import Path as P
from package_modules import stage_windows_modules
from package_zip import publish_windows_zip, windows_text_bytes
from native_runtime_lock import verify_runtime, verify_runtime_zip
from windows_release_inputs import verify as verify_win_inputs, lock_for, check_electron, check_addons
from tempfile import mkdtemp
root=P(__file__).resolve().parents[1]; D=P(sys.argv[1]).resolve(); D.mkdir(parents=True,exist_ok=True)
if not D.is_dir(): raise SystemExit('Invalid staging directory')
out=root/'artifacts/ru-import'; out.mkdir(parents=True,exist_ok=True)
runtime=root/'node_modules/electron'; ver=json.loads((runtime/'package.json').read_text(encoding='utf8'))['version']
targets={'win':['win'],'linux':['linux'],'all':['win','linux']}[sys.argv[3] if len(sys.argv)>3 else 'all']
meta=json.loads((root/'package.json').read_text(encoding='utf8')); label=meta['version']+'-'+meta['buildRelease']
if 'linux' in targets:
 nfpm=P(sys.argv[2]); deps=D/'linuxdeps/node_modules'; linuxzip=D/f'electron-v{ver}-linux-x64.zip'
 if not (deps/'@lydell/node-pty-linux-x64/prebuilds/linux-x64/pty.node').is_file(): raise SystemExit('Missing staged Linux PTY')
 with (deps/'@lydell/node-pty-linux-x64/prebuilds/linux-x64/pty.node').open('rb') as fh:
  if fh.read(4)!=b'\x7fELF':raise SystemExit('Invalid Linux PTY')
 with linuxzip.open('rb') as fh:
  if hashlib.file_digest(fh,'sha256').hexdigest()!=json.loads((runtime/'checksums.json').read_text())[linuxzip.name]:raise SystemExit('Linux Electron checksum mismatch')
# Never ship a release that silently drops its embedded transport.
win_lock=root/'native/rdp/runtime-lock.win32-x64.json'
for plat in targets:
 platform,exe=('win32','portico-rdp.exe') if plat=='win' else ('linux','portico-rdp')
 if not (root/'native/rdp'/(platform+'-x64')/exe).is_file():raise SystemExit('Missing embedded RDP runtime: '+platform)
 if plat=='win':
  print('Pinned Windows RDP source:',verify_runtime(root/'native/rdp/win32-x64',win_lock),'files')
  print('Pinned Electron and npm binaries:',verify_win_inputs(root)); win_inputs=lock_for(root)
for plat in targets:
 base=P(mkdtemp(prefix='stage-'+label+'-'+plat+'-',dir=D)); modes={};links={}
 if plat=='win':shutil.copytree(runtime/'dist',base,dirs_exist_ok=True);check_electron(base,win_inputs['electron']);(base/'electron.exe').rename(base/'Portico.exe')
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
 if plat=='win':verify_runtime(app/'native/rdp/win32-x64',win_lock)
 for d in ['dist','dist-electron']:shutil.copytree(root/d,app/d)
 nm=app/'node_modules'
 if plat=='win':print('Windows runtime JS packages:',stage_windows_modules(root,nm));check_addons(nm,win_inputs['addons'])
 else:shutil.copytree(deps,nm,ignore=shutil.ignore_patterns('.bin','.package-lock.json','*.cmd','*.ps1'))
 # Combine the renderer inventory with the packages actually staged for this OS.
 from importlib.util import spec_from_file_location,module_from_spec
 specpkg=spec_from_file_location('pkg_notices',root/'scripts/package_notices.py');mod=module_from_spec(specpkg);specpkg.loader.exec_module(mod);mod.collect(app,nm);shutil.copyfile(root/'LICENSE',app/'LICENSE');
 if plat=='win':
  license_bytes=windows_text_bytes(root/'LICENSE')
  ui_license=app/'dist/PORTICO-LICENSE.txt'
  if windows_text_bytes(ui_license)!=license_bytes:raise ValueError('Generated Portico license differs from source')
  (app/'LICENSE').write_bytes(license_bytes);ui_license.write_bytes(license_bytes)
  (app/'native/rdp/host-metrics.ps1').write_bytes(windows_text_bytes(root/'native/rdp/host-metrics.ps1'))
  f=out/f'Portico-{label}-windows-x64.zip';publish_windows_zip(base,f,prepublish=lambda archive:verify_runtime_zip(archive,win_lock));print('Verified Windows ZIP:',f);continue
 contents=[]
 for p in base.rglob('*'):
  if not p.is_file():continue
  rel=p.relative_to(base).as_posix();mode=0o755 if rel.endswith('/linux-x64/portico-rdp') else (modes.get(rel,0o644) or 0o644);contents.append({'src':str(p),'dst':'/opt/portico/'+rel,'file_info':{'mode':mode}})
 for rel,dest in links.items():contents.append({'src':dest,'dst':'/opt/portico/'+rel,'type':'symlink'})
 launcher=D/'portico-launcher';launcher.write_bytes(b'#!/bin/sh\nexec /opt/portico/electron "$@"\n');contents.append({'src':str(launcher),'dst':'/usr/bin/portico','file_info':{'mode':493}})
 desk=D/'portico.desktop';desk.write_bytes(b'[Desktop Entry]\nName=Portico\nType=Application\nExec=/usr/bin/portico\nTerminal=false\nCategories=Network;System;\n');contents.append({'src':str(desk),'dst':'/usr/share/applications/portico.desktop'});
 cfg={'name':'portico','version':'0.1.0','release':meta['buildRelease'],'arch':'amd64','platform':'linux','maintainer':'fastchip','description':'Portico SSH terminal and human-approved tasks','license':'MIT AND LicenseRef-Bundled-Third-Party','depends':['gtk3','nss','alsa-lib','libX11','libxkbcommon','mesa-libgbm','at-spi2-core','libdrm','nodejs >= 22'],'contents':contents};spec=D/'nfpm.json';spec.write_text(json.dumps(cfg));sp.run([str(nfpm),'package','-f',str(spec),'-p','rpm','-t',str(out/f'portico-{label}.x86_64.rpm')],check=True)
print('packages created',flush=True)
