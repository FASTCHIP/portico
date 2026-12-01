"""Test the actual ZIP publisher: a valid old ZIP is not its staging manifest."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from zipfile import ZipFile
from package_zip import publish_windows_zip, verify_members, windows_text_bytes


class TestReleaseZip(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=os.getenv('TMPDIR'))
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.stage = root / 'stage'
        self.stage.mkdir()
        self.out = root / 'release.zip'

    def test_repack_replaces_contents_not_updates_archive(self):
        s, z = self.stage, self.out
        (s/'empty').mkdir(); (s/'removed.dll').write_bytes(b'removed fixture'); (s/'common').write_bytes(b'first')
        publish_windows_zip(s,z)
        (s/'removed.dll').unlink(); (s/'common').write_bytes(b'new!!'); (s/'added').write_bytes(b'new')
        publish_windows_zip(s,z)
        with ZipFile(z) as result:
            self.assertEqual(set(result.namelist()), {'common','added','empty/'})
            self.assertIsNone(result.testzip()); self.assertEqual(result.read('common'), b'new!!')

    def test_failed_validation_keeps_previous_complete_archive(self):
        (self.stage/'common').write_bytes(b'first'); publish_windows_zip(self.stage,self.out)
        old=self.out.read_bytes(); (self.stage/'common').write_bytes(b'second')
        with mock.patch('package_zip.verify_members',side_effect=ValueError('manifest mismatch')):
            with self.assertRaises(ValueError): publish_windows_zip(self.stage,self.out)
        self.assertEqual(self.out.read_bytes(),old)
        self.assertEqual(set(p.name for p in self.out.parent.iterdir()),{'stage','release.zip'})

    def test_missing_stage_cannot_replace_an_existing_zip(self):
        (self.stage/'data').write_bytes(b'OK'); publish_windows_zip(self.stage,self.out)
        old=self.out.read_bytes()
        with self.assertRaises(ValueError): publish_windows_zip(self.stage/'missing',self.out)
        self.assertEqual(self.out.read_bytes(),old)

    def test_matching_names_and_sizes_do_not_hide_changed_bytes(self):
        (self.stage/'data').write_bytes(b'OK'); publish_windows_zip(self.stage,self.out)
        (self.stage/'data').write_bytes(b'NO')
        with self.assertRaises(ValueError): verify_members(self.stage,self.out)

    def test_zip_bytes_ignore_staging_mtime_and_insertion_order(self):
        for name in ['z','a']:
            (self.stage/name).write_bytes(name.encode('ascii')); os.utime(self.stage/name,(1640995200,1640995200))
        (self.stage/'empty').mkdir();publish_windows_zip(self.stage,self.out); first=self.out.read_bytes()
        for name in ['a','z']:
            (self.stage/name).unlink();(self.stage/name).write_bytes(name.encode('ascii'));os.utime(self.stage/name,(1672531200,1672531200))
        os.utime(self.stage/'empty',(1672531200,1672531200));publish_windows_zip(self.stage,self.out)
        self.assertEqual(first,self.out.read_bytes())

    def test_first_party_text_has_identical_crlf_without_rewriting_sources(self):
        p=self.stage/'LICENSE';lf='Portico\nТест\n\n'.encode('utf-8');crlf=lf.replace(b'\n',b'\r\n')
        for original in (lf,crlf):
            p.write_bytes(original);self.assertEqual(windows_text_bytes(p),crlf);self.assertEqual(p.read_bytes(),original)
        for invalid in (b'binary\x00file',b'stranded\rreturn'):
            p.write_bytes(invalid)
            with self.assertRaises(ValueError):windows_text_bytes(p)


if __name__ == '__main__': unittest.main()
