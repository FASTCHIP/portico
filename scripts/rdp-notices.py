"""Match shipped DLL bytes to cached upstream packages; retain original notices."""
from pathlib import Path
import tarfile,hashlib,json
root=Path(__file__).resolve().parents[1];native=root/'native/rdp/win32-x64';wanted={p.name.lower():hashlib.sha256(p.read_bytes()).digest() for p in native.rglob('*.dll')};seen=set();rows=[]
for pkg in sorted((root/'artifacts/rdp-sdk/cache').glob('*.pkg.tar.zst')):
 info={};files=[];licenses=[]
 with tarfile.open(pkg,'r|*') as t:
  for m in t:
   if not m.isfile():continue
   n=m.name;b=Path(n).name.lower()
   if n=='.PKGINFO':
    for line in t.extractfile(m).read().decode().splitlines():
     if ' = ' in line:
      k,v=line.split(' = ',1);info.setdefault(k,[]).append(v)
   elif b in wanted and hashlib.sha256(t.extractfile(m).read()).digest()==wanted[b]:files.append(b)
   elif '/share/licenses/' in n or b.startswith(('copying','license','notice','copyright')):licenses.append(n+'\n'+t.extractfile(m).read().decode('utf8','replace'))
 if files:
  seen.update(files);rows.append(dict(name=info['pkgname'][0],version=info['pkgver'][0],license='; '.join(info.get('license',[])),files=sorted(files),text='\n\n'.join(licenses)))
prefix=Path('C:/msys64');db=prefix/'var/lib/pacman/local'
for owner in db.glob('mingw-w64-x86_64-*'):
 listing=owner/'files'
 if not listing.exists():continue
 names=listing.read_text(errors='replace').splitlines();dlls=[]
 for n in names:
  b=Path(n).name.lower()
  if b in wanted and b not in seen and (prefix/n).is_file() and hashlib.sha256((prefix/n).read_bytes()).digest()==wanted[b]:dlls.append(b)
 if dlls:
  d={v.split('\n')[0]:v.split('\n')[1:] for v in (owner/'desc').read_text().strip().split('\n\n')};name=d['%NAME%'][0];text='\n\n'.join(n+'\n'+(prefix/n).read_text(errors='replace') for n in names if '/share/licenses/' in n and (prefix/n).is_file());rows.append(dict(name=name,version=d['%VERSION%'][0],license='; '.join(d.get('%LICENSE%',[])),files=dlls,text=text));seen.update(dlls)
print('Matched:' ,len(seen),'of',len(wanted),'Missing:',sorted(set(wanted)-seen));print('Missing original notices:',[r['name'] for r in rows if not r['text']]);(native/'native-notices.json').write_text(json.dumps(rows,ensure_ascii=False),encoding='utf8');assert seen==set(wanted)
