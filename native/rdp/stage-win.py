"""Stage the PE import closure for local embedded RDP QA (not a license manifest)."""
import pathlib as p,subprocess as sp,shutil,re,os
root=p.Path(__file__).resolve().parents[2];dst=root/'native/rdp/win32-x64';sdk=root/'artifacts/rdp-sdk/unpacked/mingw64/bin';sys=p.Path(os.environ['SystemRoot'])/'System32';tool=p.Path('C:/msys64/mingw64/bin');q=[dst/'portico-rdp.exe'];seen=set()
while q:
 f=q.pop();key=f.name.lower()
 if key in seen:continue
 seen.add(key)
 for n in map(str.strip,re.findall(r'DLL Name: (.+)',sp.check_output([str(tool/'objdump.exe'),'-p',str(f)]).decode(errors='replace'))):
  if (sys/n).is_file() or n.lower().startswith(('api-ms-','ext-ms-')):continue
  z=next((d/n for d in (sdk,tool) if (d/n).is_file()),None);assert z,n
  if not (dst/n).exists():shutil.copyfile(z,dst/n)
  q.append(dst/n)
print('runtime closure',len(seen));sp.run([str(dst/'portico-rdp.exe'),'--version'],check=True,cwd=dst,env={**os.environ,'PATH':str(sys)})
