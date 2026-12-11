import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SPEC=importlib.util.spec_from_file_location('host_upgrade',Path(__file__).resolve().parents[1]/'scripts/host-upgrade.py')
upgrade=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(upgrade)

class UpgradeTests(unittest.TestCase):
    def setUp(self):
        temporary=tempfile.TemporaryDirectory(prefix='iris-upgrade-test-')
        self.addCleanup(temporary.cleanup)
        self.base=Path(temporary.name)
        self.source=self.base/'release'
        self.target=self.base/'host'
        self.backups=self.base/'backups'
        for root,name,version in [(self.source,'irisloader','new'),(self.target,'mqga','old')]:
            self.put(root,'package.json',json.dumps({'name':name,'version':version}))
            for entry in upgrade.REQUIRED:
                self.put(root,entry,version)
        self.put(self.source,'src/new-module.js','added')
        self.put(self.target,'plugins/private/manifest.json','private plugin')
        self.put(self.target,'data/settings.json','keep data')
        self.put(self.target,'logs/runtime.log','keep log')
        self.guard=patch.object(upgrade,'qq_running',return_value=False)
        self.guard.start()
        self.addCleanup(self.guard.stop)
    def put(self,root,name,content):
        file=root/name
        file.parent.mkdir(parents=True,exist_ok=True)
        file.write_text(content,encoding='utf-8')
        return file
    def apply(self):
        return upgrade.apply_upgrade(self.source,self.target,self.backups)
    def test_preview_does_not_write(self):
        result=upgrade.plan_upgrade(self.source,self.target)
        self.assertEqual(result['fromVersion'],'old')
        self.assertFalse(self.backups.exists())
        self.assertEqual((self.target/'src/main.js').read_text(),'old')
    def test_upgrade_keeps_user_data_and_records_exact_hashes(self):
        receipt=self.apply()
        self.assertEqual((self.target/'src/main.js').read_text(),'new')
        for name,value in [('plugins/private/manifest.json','private plugin'),('data/settings.json','keep data'),('logs/runtime.log','keep log')]:
            self.assertEqual((self.target/name).read_text(),value)
        record=json.loads(receipt.read_text())
        self.assertEqual(record['status'],'installed-awaiting-restart')
        self.assertTrue(all(upgrade.sha(self.target/item['path'])==item['installedSHA256'] for item in record['entries']))
    def test_exact_restore_removes_only_new_code(self):
        receipt=self.apply()
        self.assertTrue(upgrade.rollback(receipt)['preview'])
        upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'src/main.js').read_text(),'old')
        self.assertFalse((self.target/'src/new-module.js').exists())
        self.assertEqual((self.target/'data/settings.json').read_text(),'keep data')
        upgrade.rollback(receipt,True)
    def test_running_qq_blocks_before_backup_or_write(self):
        with patch.object(upgrade,'qq_running',return_value=True),self.assertRaisesRegex(RuntimeError,'QQ is running'):
            self.apply()
        self.assertFalse(self.backups.exists())
        self.assertEqual((self.target/'src/main.js').read_text(),'old')
    def test_partial_copy_failure_rolls_back(self):
        original=upgrade.atomic_copy
        def fail(source,target):
            if Path(source)==self.source/'src/preload.js':
                raise OSError('locked file')
            return original(source,target)
        with patch.object(upgrade,'atomic_copy',side_effect=fail),self.assertRaisesRegex(OSError,'locked file'):
            self.apply()
        self.assertEqual((self.target/'src/main.js').read_text(),'old')
        self.assertFalse((self.target/'src/new-module.js').exists())
        receipt=next(self.backups.glob('*/receipt.json'))
        self.assertEqual(json.loads(receipt.read_text())['status'],'rolled-back')
    def test_restore_refuses_later_edits_before_touching_other_files(self):
        receipt=self.apply()
        self.put(self.target,'src/preload.js','later edit')
        with self.assertRaisesRegex(RuntimeError,'Later edits'):
            upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'src/main.js').read_text(),'new')
        self.assertEqual((self.target/'src/preload.js').read_text(),'later edit')
    def test_backup_tampering_is_detected(self):
        receipt=self.apply()
        (receipt.parent/'files/src/main.js').write_text('tampered')
        with self.assertRaisesRegex(ValueError,'Backup hash mismatch'):
            upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'src/main.js').read_text(),'new')
    def test_source_and_target_cannot_overlap(self):
        for target in [self.source,self.source/'nested']:
            with self.assertRaises(ValueError):
                upgrade.plan_upgrade(self.source,target)
    def test_private_paths_inside_source_code_are_rejected(self):
        self.put(self.source,'src/data/private.json','private')
        with self.assertRaisesRegex(ValueError,'Private/runtime'):
            self.apply()
        self.assertFalse(self.backups.exists())
    def test_malicious_receipt_path_cannot_touch_data(self):
        receipt=self.apply()
        record=json.loads(receipt.read_text())
        record['entries'][0]['path']='data/settings.json'
        receipt.write_text(json.dumps(record))
        with self.assertRaisesRegex(ValueError,'host code'):
            upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'data/settings.json').read_text(),'keep data')
    def test_linked_code_target_is_rejected(self):
        file=self.target/'src/main.js'
        file.rename(self.target/'src/main.saved')
        file.symlink_to(self.target/'src/main.saved')
        with self.assertRaisesRegex(ValueError,'Redirected'):
            self.apply()
        self.assertFalse(self.backups.exists())
    def test_partial_restore_can_resume(self):
        receipt=self.apply()
        original=upgrade.atomic_copy
        def fail(source,target):
            if Path(target)==self.target/'src/main.js':
                raise OSError('restore locked')
            return original(source,target)
        with patch.object(upgrade,'atomic_copy',side_effect=fail),self.assertRaisesRegex(OSError,'restore locked'):
            upgrade.rollback(receipt,True)
        upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'src/main.js').read_text(),'old')
        self.assertFalse((self.target/'src/new-module.js').exists())

    def test_invalid_receipt_shapes_fail_before_any_restore(self):
        receipt=self.apply()
        baseline=json.loads(receipt.read_text())
        mutations=[
            lambda r:r.update(status='unknown'),
            lambda r:r.update(target='relative-host'),
            lambda r:r['entries'][0].update(installedSHA256=None),
            lambda r:r['entries'][0].update(previousSHA256='bad'),
            lambda r:r['entries'][0].update(path='src//main.js'),
            lambda r:r['entries'].append(dict(r['entries'][0])),
            lambda r:r['applied'].append(r['applied'][0]),
            lambda r:r.update(applied=[{}]),
        ]
        for mutate in mutations:
            record=json.loads(json.dumps(baseline))
            mutate(record)
            receipt.write_text(json.dumps(record))
            with self.subTest(record=record),self.assertRaises(ValueError):
                upgrade.rollback(receipt,True)
            self.assertEqual((self.target/'src/main.js').read_text(),'new')
            self.assertEqual((self.target/'data/settings.json').read_text(),'keep data')
        receipt.write_text(json.dumps(baseline))
        upgrade.rollback(receipt,True)
        self.assertEqual((self.target/'src/main.js').read_text(),'old')

if __name__=='__main__':
    unittest.main()
