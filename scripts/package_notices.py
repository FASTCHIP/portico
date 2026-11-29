import json,re
from pathlib import Path

def collect(app,nm):
 f=app/'dist/third-party.json';records={(r['name'],r['version']):r for r in json.loads(f.read_text(encoding='utf8'))}; pending=[nm]
 while pending:
  modules=pending.pop();children=[p for p in modules.iterdir() if p.is_dir() and not p.name.startswith('.')];packages=[x for p in children for x in (list(p.iterdir()) if p.name.startswith('@') else [p]) if (x/'package.json').exists()];
  for p in packages:
   m=json.loads((p/'package.json').read_text(encoding='utf8'));key=m['name'],m['version'];lic=m.get('license') or 'See component notices';files=[x for x in p.iterdir() if x.is_file() and re.match(r'(licen[sc]e|notice|copying)([.\-]|$)',x.name,re.I)];text='\n\n'.join(x.read_text(encoding='utf8',errors='replace') for x in files);records[key]={'name':key[0],'version':key[1],'license':str(lic),'text':text};
   if (p/'node_modules').is_dir():pending.append(p/'node_modules')
 native=app/'native/rdp/win32-x64/native-notices.json'
 if native.is_file():
  for record in json.loads(native.read_text(encoding='utf8')):records[record['name'],record['version']]=record
 rows=sorted(records.values(),key=lambda x:(x['name'].lower(),x['version']));f.write_text(json.dumps(rows,ensure_ascii=False),encoding='utf8');(app/'THIRD-PARTY-NOTICES.txt').write_text('\n\n'.join(f"{r['name']} {r['version']} — {r['license']}\n{r['text']}" for r in rows),encoding='utf8');print('Notices:',len(rows),'components')
