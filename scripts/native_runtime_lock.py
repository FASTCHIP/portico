"""Offline Windows release gate. The reviewed lock lives outside the untrusted runtime."""
import hashlib
import json

import re
import stat
from pathlib import Path
from zipfile import ZipFile

PLATFORM = 'win32-x64'
PREFIX = 'resources/app/native/rdp/win32-x64/'
REQUIRED = {'portico-rdp.exe', 'libwinpr3.dll', 'libfreerdp3.dll', 'libfreerdp-client3.dll',
            'libssl-3-x64.dll', 'libcrypto-3-x64.dll', 'ossl-modules/legacy.dll', 'native-notices.json'}
RESERVED = {'CON', 'PRN', 'AUX', 'NUL', *(f'COM{i}' for i in range(1, 10)), *(f'LPT{i}' for i in range(1, 10))}


def unique_pairs(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError(f'duplicate JSON key: {key}')
        out[key] = value
    return out


def validate_name(name):
    for segment in name.split('/'):
        if (not re.fullmatch(r'[a-zA-Z0-9_-][a-zA-Z0-9.+_-]*', segment) or segment.endswith('.')
                or segment.split('.', 1)[0].upper() in RESERVED):
            raise ValueError(f'invalid runtime path: {name!r}')


def read_lock(filename):
    lock = json.loads(Path(filename).read_bytes(), object_pairs_hook=unique_pairs)
    if (not isinstance(lock, dict) or type(lock.get('schema')) is not int or lock['schema'] != 1
            or lock.get('platform') != PLATFORM):
        raise ValueError('invalid runtime lock schema or platform')
    components = lock.get('components'); files = lock.get('files')
    if (not isinstance(components, dict) or set(components) != {'FreeRDP / WinPR', 'OpenSSL'}
            or not all(isinstance(v, str) and re.fullmatch(r'\d+\.\d+\.\d+', v) for v in components.values())):
        raise ValueError('invalid runtime lock component versions')
    if not isinstance(files, dict) or not REQUIRED <= files.keys():
        raise ValueError('required runtime file missing from lock')
    names = set()
    for key, value in files.items():
        validate_name(key)
        if key.casefold() in names or not isinstance(value, str) or not re.fullmatch(r'[a-f0-9]{64}', value):
            raise ValueError(f'invalid SHA-256 or duplicate name in lock: {key}')
        names.add(key.casefold())
    directories = {'/'.join(k.split('/')[:i]) for k in files for i in range(1, len(k.split('/')))}
    if (len(set(d.casefold() for d in directories)) != len(directories)
            or names.intersection(d.casefold() for d in directories)):
        raise ValueError('ambiguous directory name in lock')
    return files, directories, components


def digest(f):
    return hashlib.file_digest(f, 'sha256').hexdigest()


def check_sets(expected, actual, label):
    missing, extra = sorted(set(expected) - set(actual)), sorted(set(actual) - set(expected))
    if missing or extra:
        raise ValueError(f'{label}: missing {missing[:5]}; extra {extra[:5]}')


def check_notices(data, components):
    rows = json.loads(data, object_pairs_hook=unique_pairs)
    if not isinstance(rows, list) or any(not isinstance(r, dict) for r in rows):
        raise ValueError('invalid native notices')
    for name, version in components.items():
        items = [r for r in rows if r.get('name') == name]
        if (len(items) != 1 or items[0].get('version') != version
                or not isinstance(items[0].get('text'), str) or not items[0]['text'].strip()):
            raise ValueError(f'native notice mismatch: {name} {version}')


def reject_link(path, info):
    if (stat.S_ISLNK(info.st_mode)
            or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError(f'runtime link/reparse point: {path.name}')


def verify_runtime(root, lock_path):
    files, dirs, components = read_lock(lock_path)
    root = Path(root)
    info = root.lstat(); reject_link(root, info)
    if not stat.S_ISDIR(info.st_mode): raise ValueError('missing runtime directory')
    actual = {}; actual_dirs = set(); pending = [root]
    while pending:
        folder = pending.pop()
        for p in folder.iterdir():
            name = p.relative_to(root).as_posix(); validate_name(name)
            info = p.lstat(); reject_link(p, info)
            if stat.S_ISDIR(info.st_mode):
                actual_dirs.add(name)
                if name in dirs: pending.append(p)
            elif stat.S_ISREG(info.st_mode): actual[name] = p
            else: raise ValueError(f'unexpected runtime entry: {name}')
    check_sets(dirs, actual_dirs, 'runtime directories'); check_sets(files, actual, 'runtime files')
    for name, expected in files.items():
        with actual[name].open('rb') as f:
            if digest(f) != expected: raise ValueError(f'runtime SHA-256 mismatch: {name}')
    check_notices(actual['native-notices.json'].read_bytes(), components)
    return len(files)


def verify_runtime_zip(filename, lock_path):
    """Independent pre-publication check: a changed stage must not become the oracle for its own ZIP."""
    files, dirs, components = read_lock(lock_path)
    with ZipFile(filename, 'r') as z:
        actual, actual_dirs, seen = {}, set(), set()
        for entry in z.infolist():
            key = entry.filename
            if not key.replace('\\', '/').casefold().startswith(PREFIX.casefold()): continue
            if not key.startswith(PREFIX) or key.casefold() in seen:
                raise ValueError('duplicate or noncanonical native ZIP path')
            seen.add(key.casefold()); name = key[len(PREFIX):]
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir():
                if mode not in (0, stat.S_IFDIR) or entry.file_size: raise ValueError('invalid ZIP directory')
                if name: validate_name(name[:-1]); actual_dirs.add(name[:-1])
            else:
                validate_name(name)
                if mode not in (0, stat.S_IFREG): raise ValueError('unexpected ZIP native file type')
                actual[name] = entry
        check_sets(dirs, actual_dirs, 'ZIP runtime directories'); check_sets(files, actual, 'ZIP runtime files')
        for name, expected in files.items():
            with z.open(actual[name]) as f:
                if digest(f) != expected: raise ValueError(f'ZIP runtime SHA-256 mismatch: {name}')
        check_notices(z.read(actual['native-notices.json']), components)
    return len(files)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path, help='runtime directory or portable ZIP')
    parser.add_argument('--lock', type=Path, default=Path(__file__).resolve().parents[1]/'native/rdp/runtime-lock.win32-x64.json')
    args = parser.parse_args()
    try:
        verify = verify_runtime if args.input.is_dir() else verify_runtime_zip
        print(f'RDP_LOCK_OK {verify(args.input, args.lock)} files ({PLATFORM})')
    except (OSError, ValueError) as exc:
        parser.exit(1, f'RDP_LOCK_FAILED: {exc}\n')
