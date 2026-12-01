"""Verify Windows release hashes before probing native APIs in a separate 64-bit process."""
import argparse
import json
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I -S also works.
from native_runtime_lock import read_lock, verify_runtime

# All variable data goes over stdin, never into PowerShell source. No policy or system changes.
PROBE = """$ErrorActionPreference='Stop'
try {
  [Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
  [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
  $r = [Console]::In.ReadToEnd() | ConvertFrom-Json
  Add-Type -Path $r.source
  $v = [PorticoNativeProbe]::Inspect($r.root,[string[]]$r.members,$r.freerdp,$r.openssl)
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $v -Depth 5 -Compress))
} catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }
"""


def live_runtime(root, lock):
    if os.name != 'nt' or struct.calcsize('P') != 8: raise ValueError('requires 64-bit Windows Python')
    root = Path(root).absolute(); lock = Path(lock).resolve(); raw = lock.read_bytes()
    count = verify_runtime(root, lock); members, _, versions = read_lock(lock)
    if lock.read_bytes() != raw: raise ValueError('release lock changed during byte verification')
    # Python/hashlib/ctypes can already have OpenSSL/libffi loaded. Do not count these as app DLLs.
    system = Path(os.environ['SystemRoot'])/'System32'; ps = system/'WindowsPowerShell/v1.0/powershell.exe'
    source = Path(__file__).with_name('native_runtime_probe.cs').resolve(strict=True)
    payload = json.dumps(dict(source=str(source),root=str(root),members=list(members),freerdp=versions['FreeRDP / WinPR'],openssl=versions['OpenSSL']))
    with tempfile.TemporaryDirectory(prefix='portico-dll-qa-', dir=os.environ.get('TMPDIR')) as d:
        env = {k:v for k,v in os.environ.items() if k.upper() in {'SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','PROGRAMFILES','PROGRAMFILES(X86)','PROGRAMW6432','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','OS'}}
        for folder in ('roaming','local','home'): (Path(d)/folder).mkdir()
        env.update(PATH=str(system),TMP=d,TEMP=d,TMPDIR=d,USERPROFILE=str(Path(d)/'home'),HOME=str(Path(d)/'home'),APPDATA=str(Path(d)/'roaming'),LOCALAPPDATA=str(Path(d)/'local'),OPENSSL_MODULES=str(root/'ossl-modules'))
        proc=subprocess.run([str(ps),'-NoLogo','-NoProfile','-NonInteractive','-Command',PROBE],input=payload.encode('utf8'),cwd=d,env=env,capture_output=True,timeout=55)
        if proc.returncode: raise ValueError('native QA worker: '+proc.stderr.decode('utf8','replace').strip()[:500])
        result=json.loads(proc.stdout.decode('utf-8-sig')); loaded=result.get('loadedFromRuntime',[])
        if (result.get('pinnedFiles')!=count or result.get('freerdp')!=versions['FreeRDP / WinPR'] or result.get('winpr')!=result['freerdp']
                or result.get('providers')!=['default','legacy'] or 'ossl-modules/legacy.dll' not in loaded): raise ValueError('incomplete native API evidence')
        return result


if __name__ == '__main__':
    cli=argparse.ArgumentParser(description=__doc__); cli.add_argument('runtime',type=Path)
    cli.add_argument('--lock',type=Path,default=Path(__file__).resolve().parents[1]/'native/rdp/runtime-lock.win32-x64.json')
    args=cli.parse_args()
    try: print(json.dumps(live_runtime(args.runtime,args.lock)))
    except (OSError,ValueError,AttributeError) as exc: cli.exit(1,f'RDP_API_FAILED: {exc}\n')
