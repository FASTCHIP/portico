"""Offline release-gate tests. Dummy files are data; none are executed."""
import hashlib
import json
import os
import tempfile
import subprocess
import unittest
from pathlib import Path
from zipfile import ZipFile
from native_runtime_lock import PREFIX, verify_runtime, verify_runtime_zip
from package_zip import publish_windows_zip
from restore_native_runtime import restore


class NativeLockTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR'))
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.runtime = self.home / 'runtime'
        self.runtime.mkdir()
        self.lock = self.home / 'lock.json'
        self.components = {'FreeRDP / WinPR': '3.33.1', 'OpenSSL': '3.5.9'}
        self.notices = [{'name': k, 'version': v, 'text': 'Fixture notice'} for k, v in self.components.items()]
        files = ['portico-rdp.exe', 'libfreerdp3.dll', 'libfreerdp-client3.dll', 'libwinpr3.dll',
                 'libcrypto-3-x64.dll', 'libssl-3-x64.dll', 'ossl-modules/legacy.dll']
        for key in files:
            dest = self.runtime / key
            dest.parent.mkdir(exist_ok=True)
            dest.write_bytes(key.encode('ascii'))
        self.write_notices()
        self.model = {'schema': 1, 'platform': 'win32-x64', 'components': self.components,
                      'files': {p.relative_to(self.runtime).as_posix(): self.hash(p)
                                for p in self.runtime.rglob('*') if p.is_file()}}
        self.save()

    @staticmethod
    def hash(p):
        return hashlib.sha256(p.read_bytes()).hexdigest()

    def write_notices(self):
        (self.runtime/'native-notices.json').write_text(json.dumps(self.notices), encoding='utf-8')

    def save(self):
        self.lock.write_text(json.dumps(self.model), encoding='utf-8')

    def verify(self):
        return verify_runtime(self.runtime, self.lock)

    def test_pinned_complete_set(self):
        self.assertEqual(self.verify(), len(self.model['files']))

    def test_real_mingw_plus_character_is_not_a_path_escape(self):
        p = self.runtime/'libstdc++-6.dll'; p.write_bytes(b'fixture')
        self.model['files'][p.name] = self.hash(p); self.save()
        self.assertEqual(self.verify(), len(self.model['files']))

    def test_prepublish_checks_zip_against_lock_not_mutable_stage(self):
        stage = self.home/'app'; root = stage/PREFIX; root.parent.mkdir(parents=True); self.runtime.rename(root)
        out = self.home/'published.zip'; check = lambda z: verify_runtime_zip(z, self.lock)
        publish_windows_zip(stage, out, prepublish=check); before = self.hash(out)
        (root/'libwinpr3.dll').write_bytes(b'X' * (root/'libwinpr3.dll').stat().st_size)
        with self.assertRaisesRegex(ValueError, 'ZIP runtime SHA-256'): publish_windows_zip(stage, out, prepublish=check)
        self.assertEqual(self.hash(out), before)

    def test_zip_rejects_noncanonical_native_prefix(self):
        stage=self.home/'app'; root=stage/PREFIX; root.parent.mkdir(parents=True); self.runtime.rename(root)
        out=self.home/'alias.zip'; publish_windows_zip(stage,out)
        with ZipFile(out,'a') as z: z.writestr(PREFIX.upper()+'foreign.dll', b'not part of runtime')
        with self.assertRaisesRegex(ValueError,'noncanonical'): verify_runtime_zip(out,self.lock)

    def test_restore_only_approved_members_and_never_replace(self):
        stage=self.home/'app'; root=stage/PREFIX;root.parent.mkdir(parents=True);self.runtime.rename(root)
        (stage/'unrelated.bin').write_bytes(b'unrelated');out=self.home/'good.zip';publish_windows_zip(stage,out)
        dest=self.home/'destination';self.assertEqual(restore(out,dest,self.lock),len(self.model['files']))
        self.assertEqual({p.relative_to(dest).as_posix() for p in dest.rglob('*') if p.is_file()},set(self.model['files']))
        (dest/'local-note').write_bytes(b'keep');
        with self.assertRaisesRegex(ValueError,'already exists'):restore(out,dest,self.lock)
        self.assertEqual((dest/'local-note').read_bytes(),b'keep')
        (root/'libwinpr3.dll').write_bytes(b'not correct');publish_windows_zip(stage,out)
        empty=self.home/'untouched';
        with self.assertRaisesRegex(ValueError,'SHA-256'):restore(out,empty,self.lock)
        self.assertFalse(empty.exists())

    def test_changed_same_length(self):
        p = self.runtime/'libwinpr3.dll'
        p.write_bytes(b'X' * p.stat().st_size)
        with self.assertRaisesRegex(ValueError, 'SHA-256.*libwinpr3.dll'): self.verify()

    def test_missing_dynamic_provider(self):
        (self.runtime/'ossl-modules/legacy.dll').unlink()
        with self.assertRaisesRegex(ValueError, 'missing.*legacy.dll'): self.verify()

    def test_unlisted_sibling_or_empty_directory(self):
        p = self.runtime/'extra.dll'; p.write_bytes(b'dummy')
        with self.assertRaisesRegex(ValueError, 'extra.*extra.dll'): self.verify()
        p.unlink(); (self.runtime/'empty').mkdir()
        with self.assertRaisesRegex(ValueError, 'extra.*empty'): self.verify()

    def test_metadata_must_match_even_if_bytes_pinned(self):
        self.notices[0]['version'] = '0.0.1'
        self.write_notices(); self.model['files']['native-notices.json'] = self.hash(self.runtime/'native-notices.json'); self.save()
        with self.assertRaisesRegex(ValueError, 'notice'): self.verify()

    def test_duplicate_component_or_empty_notice_rejected(self):
        for rows in [self.notices+[self.notices[0]], [dict(self.notices[0], text=' '), self.notices[1]]]:
            p = self.runtime/'native-notices.json'; p.write_text(json.dumps(rows), encoding='utf8')
            self.model['files']['native-notices.json'] = self.hash(p); self.save()
            with self.subTest(rows=len(rows)), self.assertRaisesRegex(ValueError, 'notice'): self.verify()

    def test_duplicate_json_keys_in_lock(self):
        self.lock.write_text(self.lock.read_text().replace('"schema": 1', '"schema": 1, "schema": 1'), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'duplicate'): self.verify()

    def test_case_alias_and_invalid_lock_paths(self):
        old = self.model['files'].copy()
        for name in ['LIBWINPR3.DLL', '../outside', 'x\\file', 'file:alt', 'aux.dll', 'file.', '/root', 'a//b']:
            self.model['files'] = {**old, name: 'a'*64}; self.save()
            with self.subTest(name=name), self.assertRaises(ValueError): self.verify()

    def test_cannot_drop_required_file_from_lock_and_package(self):
        name = 'ossl-modules/legacy.dll'; (self.runtime/name).unlink(); del self.model['files'][name]; self.save()
        with self.assertRaisesRegex(ValueError, 'required'): self.verify()

    def test_linked_runtime_member_rejected_without_following(self):
        p = self.runtime/'libwinpr3.dll'; outside = self.home/'same-bytes'; p.rename(outside)
        try: p.symlink_to(outside)
        except OSError:
            if os.name != 'nt': raise
            # Windows may deny file symlinks to regular users. Exercise a real directory junction instead.
            outside.rename(p); providers=self.runtime/'ossl-modules'; dest=self.home/'providers'; providers.rename(dest)
            result=subprocess.run(['cmd.exe','/d','/c','mklink','/J',str(providers),str(dest)],capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr)
            try:
                with self.assertRaisesRegex(ValueError, 'link|reparse'): self.verify()
            finally: providers.rmdir()
        else:
            with self.assertRaisesRegex(ValueError, 'link|reparse'): self.verify()


if __name__ == '__main__': unittest.main()
