"""Publish a fresh portable ZIP only when every member matches the stage."""
import hashlib
import os
import shutil
from pathlib import Path
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED


def entries(stage):
    stage = Path(stage)
    if not stage.is_dir() or stage.is_symlink() or (hasattr(stage,'is_junction') and stage.is_junction()):
        raise ValueError(f'Not a staging directory: {stage}')
    result = {}
    for p in sorted(stage.rglob('*')):
        if p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()):
            raise ValueError(f'Unexpected link in Windows stage: {p}')
        name = p.relative_to(stage).as_posix()
        if p.is_dir():
            result[name + '/'] = p
        elif p.is_file():
            result[name] = p
        else:
            raise ValueError(f'Unexpected staging entry: {p}')
    return result


def digest(stream):
    h = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        h.update(block)
    return h.digest()


def windows_text_bytes(source):
    """Canonical CRLF for first-party text artifacts only. Never transcode binaries or vendor notices."""
    data = Path(source).read_bytes().replace(b'\r\n', b'\n')
    if b'\x00' in data or b'\r' in data: raise ValueError('Unexpected content in first-party Windows text file')
    data.decode('utf-8')
    return data.replace(b'\n', b'\r\n')


def verify_members(stage, filename):
    expected = entries(stage)
    with ZipFile(filename, 'r') as archive:
        actual = archive.namelist()
        if len(actual) != len(expected) or set(actual) != set(expected):
            raise ValueError('Archive has missing, duplicate, or extra members')
        for key, p in expected.items():
            info = archive.getinfo(key)
            if info.is_dir():
                if info.file_size: raise ValueError(f'Unexpected directory data: {key}')
                continue
            if info.file_size != p.stat().st_size:
                raise ValueError(f'Archive size mismatch: {key}')
            with p.open('rb') as original, archive.open(info) as compressed:
                if digest(original) != digest(compressed):
                    raise ValueError(f'Archive SHA-256 mismatch: {key}')


def write_stable_member(archive, name, source):
    # Packaging date is not a release identifier. Normalize order, timestamps and host attributes.
    info = ZipInfo(name, date_time=(2000, 1, 1, 0, 0, 0)); info.create_system = 0
    if name.endswith('/'):
        info.external_attr = (0o40755 << 16) | 0x10
        archive.writestr(info, b'', compress_type=ZIP_STORED); return
    info.external_attr = (0o100644 << 16) | 0x20; info.compress_type = ZIP_DEFLATED
    info.file_size = source.stat().st_size
    if hasattr(info,'compress_level'): info.compress_level = 3
    else: info._compresslevel = 3  # Python 3.11/3.12 spelling.
    with source.open('rb') as src, archive.open(info, 'w') as target: shutil.copyfileobj(src,target,1024*1024)


def publish_windows_zip(stage, output, *, prepublish=None):
    output = Path(output)
    # Same filesystem, exclusive name, no stale members, previous output untouched until verification.
    fd, tmp = tempfile.mkstemp(prefix='.' + output.stem + '-', suffix='.zip', dir=output.parent)
    os.close(fd)
    try:
        with ZipFile(tmp, 'w', compression=ZIP_DEFLATED, compresslevel=3, allowZip64=True) as archive:
            items=entries(stage)
            if len({k.rstrip('/').casefold() for k in items}) != len(items): raise ValueError('Ambiguous Windows ZIP name')
            for name in sorted(items): write_stable_member(archive,name,items[name])
        verify_members(stage, tmp)
        if prepublish is not None: prepublish(Path(tmp))
        os.replace(tmp, output)
    finally:
        Path(tmp).unlink(missing_ok=True)
