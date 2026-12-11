import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch

SPEC=importlib.util.spec_from_file_location('release_installer',Path(__file__).resolve().parents[1]/'scripts/install-release.py')
installer=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)
TAP=b'TAP version 13\n# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n'

class InstallArchiveTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory(prefix='iris-package-install-')
        self.addCleanup(temporary.cleanup)
        self.base=Path(temporary.name)
        self.source=self.base/'source';self.source.mkdir()
        self.target=self.base/'host';self.target.mkdir()
        self.backups=self.base/'backups'
        release=installer.RELEASE
        identity={'name':'irisloader','version':'0.3.0-alpha.3','main':'./src/main.js'}
        for name in release['ROOT_FILES']:
            self.put(self.source,name,'text')
        self.put(self.source,'package.json',json.dumps(identity))
        self.put(self.source,'package-lock.json',json.dumps({**identity,'packages':{'':identity}}))
        for name in release['DIRECTORIES']:(self.source/name).mkdir(exist_ok=True)
        for name in release['REQUIRED']:self.put(self.source,name,'new code')
        self.put(self.target,'package.json',json.dumps({'name':'mqga','version':'old'}))
        self.put(self.target,'src/main.js','old main')
        self.put(self.target,'data/keep.json','private data')
        self.archive=release['create_archive'](self.source,self.base/'release',b'build',TAP)
        self.guard=patch.dict(installer.UPGRADE['ensure_stopped'].__globals__,{'qq_running':lambda:False})
        self.guard.start();self.addCleanup(self.guard.stop)
    def put(self,root,name,value):
        file=root/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_text(value,encoding='utf-8');return file
    def install(self,apply=False,sha=None):
        return installer.install_archive(self.archive,self.target,self.backups,apply,sha)
    def rewrite(self,mutate):
        with zipfile.ZipFile(self.archive) as package:files={name:package.read(name) for name in package.namelist()}
        mutate(files)
        # Simulates a self-consistent archive with invalid metadata, not merely CRC corruption.
        manifest={'files':[{'path':name,'bytes':len(value),'sha256':installer.RELEASE['digest'](value)} for name,value in sorted(files.items()) if name!='SHA256SUMS.json']}
        files['SHA256SUMS.json']=json.dumps(manifest).encode()
        with zipfile.ZipFile(self.archive,'w') as package:
            for name,value in files.items():package.writestr(name,value)
    def test_preview_verified_archive_does_not_write_target_or_backup(self):
        result=self.install();self.assertTrue(result['preview']);self.assertEqual(result['toVersion'],'0.3.0-alpha.3')
        self.assertEqual((self.target/'src/main.js').read_text(),'old main');self.assertFalse(self.backups.exists())
    def test_install_and_rollback_preserve_private_data_and_exact_code(self):
        result=self.install(True);self.assertEqual(result['status'],'installed-awaiting-restart')
        self.assertEqual((self.target/'src/main.js').read_text(),'new code');self.assertEqual((self.target/'data/keep.json').read_text(),'private data')
        self.assertFalse((self.target/'scripts').exists())
        installer.UPGRADE['rollback'](Path(result['receipt']),True)
        self.assertEqual((self.target/'src/main.js').read_text(),'old main');self.assertFalse((self.target/'src/component.bundle.js').exists())
        self.assertEqual((self.target/'data/keep.json').read_text(),'private data')
    def test_expected_download_hash_mismatch_prevents_all_writes(self):
        with self.assertRaisesRegex(ValueError,'SHA256'):self.install(True,'0'*64)
        self.assertFalse(self.backups.exists());self.assertEqual((self.target/'src/main.js').read_text(),'old main')
    def test_corrupted_code_is_rejected_before_upgrade(self):
        with zipfile.ZipFile(self.archive) as package:files={name:package.read(name) for name in package.namelist()}
        files['src/main.js']=b'tampered'
        with zipfile.ZipFile(self.archive,'w') as package:
            for name,value in files.items():package.writestr(name,value)
        with self.assertRaisesRegex(ValueError,'hash mismatch'):self.install(True)
        self.assertFalse(self.backups.exists())
    def test_metadata_version_mismatch_is_rejected(self):
        def mutate(files):
            info=json.loads(files['release-info.json']);info['version']='other';files['release-info.json']=json.dumps(info).encode()
        self.rewrite(mutate)
        with self.assertRaisesRegex(ValueError,'version differ'):self.install(True)
        self.assertFalse(self.backups.exists())
    def test_missing_passing_test_evidence_is_not_accepted(self):
        def mutate(files):
            info=json.loads(files['release-info.json']);info['tests']['fail']=1;files['release-info.json']=json.dumps(info).encode()
        self.rewrite(mutate)
        with self.assertRaisesRegex(ValueError,'passing release test'):self.install(True)
    def test_unsafe_zip_path_is_rejected_even_with_matching_manifest(self):
        for name in ['C:/evil.js','src/./evil.js','src//evil.js','../evil.js']:
            with self.subTest(name=name):
                self.rewrite(lambda files:files.update({name:b'bad'}))
                with self.assertRaisesRegex(ValueError,'Unsafe ZIP'):self.install(True)
    def test_hash_consistent_invalid_release_is_rejected_before_backup(self):
        def replace_json(files, name, update):
            value=json.loads(files[name]);update(value);files[name]=json.dumps(value).encode()

        original=self.archive.read_bytes()
        mutations=[
            ('entry point', lambda files:replace_json(files,'package.json',lambda value:value.update(main='./src/other.js'))),
            ('lockfile version differ', lambda files:replace_json(files,'package-lock.json',lambda value:value['packages'][''].update(version='0.3.0'))),
            ('engine identity', lambda files:replace_json(files,'release-info.json',lambda value:value.update(engines=['legacy']))),
            ('passing release test', lambda files:replace_json(files,'release-info.json',lambda value:value['tests'].update(fail=False))),
            ('missing required files', lambda files:files.pop('src/preload.js')),
            ('Empty runtime artifact', lambda files:files.update({'src/component.bundle.js':b''})),
        ]
        for message,mutate in mutations:
            with self.subTest(message=message):
                self.archive.write_bytes(original)
                self.rewrite(mutate)
                with self.assertRaisesRegex(ValueError,message):self.install(True)
                self.assertFalse(self.backups.exists())
                self.assertEqual((self.target/'src/main.js').read_text(),'old main')

    def test_tap_evidence_must_match_release_totals_before_install(self):
        name='verification/release-tests.log'
        original=self.archive.read_bytes()
        scenarios=[
            ('missing required files', lambda files:files.pop(name)),
            ('all Node tests passing', lambda files:files.update({name:TAP.replace(b'# fail 0',b'# fail 1')})),
            ('TAP totals differ', lambda files:files.update({name:TAP.replace(b'# tests 1',b'# tests 2').replace(b'# pass 1',b'# pass 2')})),
        ]
        for message,mutate in scenarios:
            with self.subTest(message=message):
                self.archive.write_bytes(original)
                self.rewrite(mutate)
                with self.assertRaisesRegex(ValueError,message):self.install(True)
                self.assertFalse(self.backups.exists())
                self.assertEqual((self.target/'src/main.js').read_text(),'old main')

    def test_zip_symlink_is_rejected_before_extraction(self):
        with zipfile.ZipFile(self.archive,'a') as package:
            entry=zipfile.ZipInfo('src/linked.js');entry.create_system=3;entry.external_attr=0o120777<<16;package.writestr(entry,'../../outside')
        with self.assertRaisesRegex(ValueError,'Non-regular ZIP'):self.install(True)

if __name__=='__main__':unittest.main()
