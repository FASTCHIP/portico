"""Pure-data tests for the Windows bring-up path. Test .dll / .node members are never executed."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile
from windows_release_inputs import ADDONS, PREFIX, verify, seed


def sha(data): return hashlib.sha256(data).hexdigest()
def obj(p, value): p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(value),encoding='utf8')


class WindowsReleaseInputs(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR'));self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)/'checkout';self.nm=self.root/'node_modules'; self.mod=self.nm/'electron'
        self.d=Path(tmp.name)/'electron-v1.0.0-win32-x64.zip'; self.old=Path(tmp.name)/'local.zip'
        files={'electron.exe':b'fixture-data','resources/default_app.asar':b'more-fixture-data'}
        with ZipFile(self.d,'w') as z:
            for k,v in files.items(): z.writestr(k,v)
        tree=sha(b''.join(k.encode()+b'\0'+bytes.fromhex(sha(v))+b'\n' for k,v in sorted(files.items())))
        addons={k:sha(k.encode()) for k in ADDONS}
        self.e={'version':'1.0.0','filename':self.d.name,'archiveSha256':sha(self.d.read_bytes()),'treeSha256':tree,'files':len(files)}
        obj(self.root/'native/windows-release-inputs.json',{'schema':1,'platform':'win32-x64','electron':self.e,'addons':addons})
        obj(self.root/'package-lock.json',{'packages':{'node_modules/electron':{'version':'1.0.0'}}})
        obj(self.mod/'package.json',{'version':'1.0.0'});obj(self.mod/'checksums.json',{self.d.name:self.e['archiveSha256']})
        with ZipFile(self.old,'w') as z:
            for k in ADDONS: obj(self.nm/k.split('/')[0]/'package.json',{});z.writestr(PREFIX+k,k.encode())
            z.writestr('unrelated.txt','not copied')

    def test_clean_seed_only_pinned_inputs_then_refuse_existing(self):
        self.assertEqual(seed(self.root,self.d,self.old),(2,2));self.assertEqual(verify(self.root),(2,2))
        self.assertEqual((self.mod/'path.txt').read_bytes(),b'electron.exe');self.assertFalse((self.root/'unrelated.txt').exists())
        with self.assertRaisesRegex(ValueError,'existing'):seed(self.root,self.d,self.old)

    def test_changed_addon_and_extra_electron_file_fail_verification(self):
        seed(self.root,self.d,self.old); p=self.mod/'dist/extra.dll';p.write_bytes(b'no')
        with self.assertRaisesRegex(ValueError,'Electron distribution'):verify(self.root)
        p.unlink();k=sorted(ADDONS)[0];p=self.nm/k;p.write_bytes(b'X'*p.stat().st_size)
        with self.assertRaisesRegex(ValueError,'addon SHA-256'):verify(self.root)

    def test_invalid_dependency_inputs_never_install_partial_runtime(self):
        before=self.d.read_bytes();self.d.write_bytes(before+b'changed')
        with self.assertRaisesRegex(ValueError,'archive SHA-256'):seed(self.root,self.d,self.old)
        self.assertFalse((self.mod/'dist').exists());self.d.write_bytes(before)
        with ZipFile(self.old,'a') as z:z.writestr((PREFIX+sorted(ADDONS)[0]).upper(),b'alias')
        with self.assertRaisesRegex(ValueError,'invalid release addon'):seed(self.root,self.d,self.old)
        self.assertFalse((self.mod/'dist').exists());self.assertFalse((self.mod/'path.txt').exists());self.assertFalse(any((self.nm/k).exists() for k in ADDONS))

    def test_electron_lockfile_version_mismatch_fails(self):
        obj(self.root/'package-lock.json',{'packages':{'node_modules/electron':{'version':'9.0.0'}}})
        with self.assertRaisesRegex(ValueError,'lock/checksum'):seed(self.root,self.d,self.old)


if __name__=='__main__':unittest.main()
