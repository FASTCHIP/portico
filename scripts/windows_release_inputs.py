"""Offline Windows inputs: pin the Electron distribution and both compiled SSH dependencies."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import tempfile
from zipfile import BadZipFile, ZipFile
from native_runtime_lock import digest, reject_link, unique_pairs, validate_name

ADDONS = {'ssh2/lib/protocol/crypto/build/Release/sshcrypto.node','cpu-features/build/Release/cpufeatures.node'}
PREFIX = 'resources/app/node_modules/'


def lock_for(root):
    model=json.loads((root/'native/windows-release-inputs.json').read_bytes(),object_pairs_hook=unique_pairs)
    if model.get('schema')!=1 or model.get('platform')!='win32-x64' or set(model['addons'])!=ADDONS: raise ValueError('unexpected Windows input lock')
    e=model['electron'];mod=root/'node_modules/electron'
    package=json.loads((mod/'package.json').read_bytes());checksums=json.loads((mod/'checksums.json').read_bytes());expected=json.loads((root/'package-lock.json').read_bytes())['packages']['node_modules/electron']['version']
    if not (package['version']==e['version']==expected and e['filename']==f'electron-v{expected}-win32-x64.zip' and checksums.get(e['filename'])==e['archiveSha256']): raise ValueError('Electron package/lock/checksum mismatch')
    return model


def check_electron(root, model):
    root=Path(root);reject_link(root,root.lstat());found={};dirs=set();pending=[root]
    while pending:
        for p in pending.pop().iterdir():
            st=p.lstat();reject_link(p,st);name=p.relative_to(root).as_posix();validate_name(name)
            if stat.S_ISDIR(st.st_mode): dirs.add(name);pending.append(p)
            elif stat.S_ISREG(st.st_mode):
                with p.open('rb') as f:found[name]=digest(f)
            else:raise ValueError('unexpected Electron distribution member')
    implied={'/'.join(k.split('/')[:i]) for k in found for i in range(1,len(k.split('/')))}
    tree=hashlib.sha256(b''.join(k.encode('utf8')+b'\0'+bytes.fromhex(v)+b'\n' for k,v in sorted(found.items()))).hexdigest()
    if dirs!=implied or len(found)!=model['files'] or tree!=model['treeSha256']: raise ValueError('installed Electron distribution differs from the release lock')
    return len(found)


def check_addons(nm, model):
    for name,h in model.items():
        p=nm/name
        try:
            info=p.lstat();reject_link(p,info)
            if not stat.S_ISREG(info.st_mode) or p.resolve()!=nm.resolve()/name:raise ValueError('linked/non-regular Windows addon: '+name)
            with p.open('rb') as f:
                if digest(f)!=h:raise ValueError('Windows addon SHA-256 mismatch: '+name)
        except FileNotFoundError as err:raise ValueError('missing pinned Windows addon: '+name) from err
    return len(model)


def verify(root):
    root=Path(root);spec=lock_for(root);nm=root/'node_modules'
    return check_electron(nm/'electron/dist',spec['electron']),check_addons(nm,spec['addons'])


def seed(root, electron_archive, portable):
    root=Path(root).absolute();nm=root/'node_modules';mod=nm/'electron';spec=lock_for(root); e=spec['electron'];dist=mod/'dist';pathname=mod/'path.txt'
    targets=[dist,pathname]+[nm/k for k in sorted(spec['addons'])]
    if any(t.exists() or t.is_symlink() or t.resolve()!=t for t in targets):raise ValueError('seed needs a clean npm ci --ignore-scripts; existing or linked targets are never overwritten')
    if any(not (nm/k.split('/',1)[0]/'package.json').is_file() for k in spec['addons']):raise ValueError('pinned npm packages are missing')
    with tempfile.TemporaryDirectory(prefix='.portico-input-',dir=nm) as tmp:
        stage=Path(tmp);unpacked=stage/'dist';unpacked.mkdir()
        with Path(electron_archive).open('rb') as stream:
            if digest(stream)!=e['archiveSha256']:raise ValueError('upstream Electron archive SHA-256 mismatch')
            with ZipFile(stream) as z:
                for m in z.infolist():
                    key=m.filename.rstrip('/');validate_name(key);p=unpacked/key
                    if m.is_dir():p.mkdir(parents=True,exist_ok=True);continue
                    p.parent.mkdir(parents=True,exist_ok=True)
                    with z.open(m) as src,p.open('xb') as dest:shutil.copyfileobj(src,dest,1024*1024)
        check_electron(unpacked,e)
        with ZipFile(portable) as z:
            for k,h in spec['addons'].items():
                key=PREFIX+k;rows=[m for m in z.infolist() if m.filename.replace('\\','/').casefold()==key.casefold()]
                if len(rows)!=1 or rows[0].filename!=key or rows[0].file_size>32*1024*1024 or stat.S_IFMT(rows[0].external_attr>>16) not in (0,stat.S_IFREG):raise ValueError('invalid release addon: '+k)
                p=stage/k;p.parent.mkdir(parents=True,exist_ok=True)
                with z.open(rows[0]) as src,p.open('xb') as dest:shutil.copyfileobj(src,dest)
        check_addons(stage,spec['addons']);(stage/'path.txt').write_bytes(b'electron.exe')
        sources=[unpacked,stage/'path.txt']+[stage/k for k in sorted(spec['addons'])];installed=[]
        try:
            for src,dst in zip(sources,targets):
                dst.parent.mkdir(parents=True,exist_ok=True)
                if dst.exists() or dst.is_symlink() or dst.resolve()!=dst:raise ValueError('seed destination changed')
                src.rename(dst);installed.append((src,dst))
            return verify(root)
        except BaseException:
            for src,dst in reversed(installed):dst.rename(src)
            raise


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest='command',required=True)
    sub.add_parser('check');s=sub.add_parser('seed');s.add_argument('electron_archive',type=Path);s.add_argument('known_release_zip',type=Path)
    args=parser.parse_args();root=Path(__file__).resolve().parents[1]
    try:
        n,a=verify(root) if args.command=='check' else seed(root,args.electron_archive,args.known_release_zip)
        print(f'WINDOWS_INPUTS_OK: {n} Electron files; {a} compiled npm addons')
    except (ValueError,OSError,BadZipFile,KeyError) as err:parser.exit(1,f'WINDOWS_INPUTS_FAILED: {err}\n')
