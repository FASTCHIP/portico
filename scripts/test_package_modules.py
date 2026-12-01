"""A native install must not change release contents by leaving a local gyp configuration."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from package_modules import ROOTS, stage_windows_modules


class StagingNativeModules(unittest.TestCase):
    def test_clean_and_postinstall_layouts_produce_the_same_files(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
            home = Path(tmp); root = home/'src'; nm = root/'node_modules'; packages = {}
            for name in (*ROOTS, 'cpu-features'):
                pkg = nm/name; pkg.mkdir(parents=True)
                meta = {'name':name, 'version':'1.0.0'}
                if name == 'ssh2': meta['dependencies'] = {'cpu-features':'1.0.0'}
                (pkg/'package.json').write_text(json.dumps(meta),encoding='utf8')
                (pkg/'index.js').write_text('// fixture\n',encoding='utf8')
                packages['node_modules/'+name] = meta
            (root/'package-lock.json').write_text(json.dumps({'packages':packages}),encoding='utf8')
            for f in ['node-pty/prebuilds/win32-x64/conpty.node', 'node-pty/prebuilds/win32-x64/pty.node',
                      'cpu-features/build/Release/cpufeatures.node','ssh2/lib/protocol/crypto/build/Release/sshcrypto.node']:
                p=nm/f;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'non-executable test fixture')
            clean=home/'clean';dirty=home/'after-install'
            self.assertEqual(stage_windows_modules(root,clean),4)
            (nm/'cpu-features/buildcheck.gypi').write_text('local compiler state',encoding='utf8')
            self.assertEqual(stage_windows_modules(root,dirty),4)
            def contents(d):return {p.relative_to(d).as_posix():p.read_bytes() for p in d.rglob('*') if p.is_file()}
            self.assertEqual(contents(clean),contents(dirty));self.assertTrue((dirty/'cpu-features/build/Release/cpufeatures.node').is_file())
            self.assertFalse((dirty/'cpu-features/buildcheck.gypi').exists())

if __name__=='__main__':unittest.main()
