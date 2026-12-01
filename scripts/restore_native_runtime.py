"""Restore ONLY the independently pinned Windows RDP files from a local portable ZIP, never an existing runtime."""
import argparse
import shutil
import tempfile
from pathlib import Path
from zipfile import BadZipFile, ZipFile
from native_runtime_lock import PREFIX, read_lock, verify_runtime, verify_runtime_zip


def restore(archive, destination, lock):
    destination = Path(destination).absolute()
    if destination.exists() or destination.is_symlink(): raise ValueError('destination already exists; no files replaced')
    if not destination.parent.is_dir() or destination.parent.resolve() != destination.parent:
        raise ValueError('destination must be under an existing, unlinked directory')
    files, _, _ = read_lock(lock)
    # Use the same open file for checking and extraction; ignore ALL other ZIP contents.
    with Path(archive).open('rb') as stream:
        verify_runtime_zip(stream, lock)
        with tempfile.TemporaryDirectory(prefix='.portico-restore-',dir=destination.parent) as tmp:
            stage = Path(tmp)/'runtime'; stage.mkdir()
            with ZipFile(stream) as z:
                for name in files:
                    target = stage/name; target.parent.mkdir(parents=True,exist_ok=True)
                    with z.open(PREFIX+name) as src, target.open('xb') as out: shutil.copyfileobj(src,out,1024*1024)
            count = verify_runtime(stage,lock)
            if destination.exists() or destination.is_symlink(): raise ValueError('destination no longer empty')
            stage.rename(destination)
            return count


if __name__ == '__main__':
    root=Path(__file__).resolve().parents[1]
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('portable_zip', type=Path)
    parser.add_argument('--destination', type=Path, default=root/'native/rdp/win32-x64')
    args=parser.parse_args()
    try: print(f'RESTORED {restore(args.portable_zip,args.destination,root/"native/rdp/runtime-lock.win32-x64.json")} pinned files')
    except (OSError,ValueError,BadZipFile,KeyError) as exc: parser.exit(1,f'RESTORE_FAILED: {exc}\n')
