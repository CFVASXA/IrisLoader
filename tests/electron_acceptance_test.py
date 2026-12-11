import copy
import importlib.util
from pathlib import Path
import tempfile
import unittest

SPEC=importlib.util.spec_from_file_location('electron_acceptance',Path(__file__).resolve().parents[1]/'scripts/test-electron.py')
acceptance=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acceptance)

def valid_report():
    return {'name':'IrisLoader','test':'real-electron','runId':'current','sourceSHA256':'source', 'passed':True,'errors':[],
            'versions':{'electron':'44.3.0'},'startedAt':'2026-11-28T01:00:00Z','completedAt':'2026-11-28T01:00:04Z',
            'checks':[{'name':name,'passed':True} for name in sorted(acceptance.REQUIRED)]}

class AcceptanceTests(unittest.TestCase):
    def test_accepts_complete_current_report(self):
        report=valid_report()
        self.assertIs(acceptance.validate(report,'current','source'),report)
    def test_rejects_wrong_identity_or_failure(self):
        for key,value in [('name','Other'),('test','mock'),('runId','old'),('sourceSHA256','old-source'),('passed',False),('errors',['failed']),('errors',None)]:
            report=valid_report();report[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):
                acceptance.validate(report,'current','source')
    def test_rejects_missing_duplicate_or_bad_checks(self):
        good=valid_report()['checks']
        for checks in [None,{},[None],good[:-1],good+[good[0]], [{**item,'passed':False} for item in good]]:
            report=valid_report();report['checks']=checks
            with self.subTest(checks=checks),self.assertRaises(ValueError):
                acceptance.validate(report,'current','source')
    def test_rejects_bad_timestamp_and_runtime_metadata(self):
        for change in [{'versions':{}},{'versions':None},{'startedAt':None},{'completedAt':'invalid'},{'completedAt':'2026-11-28T00:59:59Z'},{'startedAt':'2026-11-28T01:00:00'}]:
            report=valid_report();report.update(change)
            with self.subTest(change=change),self.assertRaises(ValueError):
                acceptance.validate(report,'current','source')
    def test_fingerprint_changes_for_code_package_or_harness_not_reports(self):
        with tempfile.TemporaryDirectory(prefix='iris-acceptance-proof-') as temporary:
            root=Path(temporary)
            for name in ['package.json','scripts/electron-smoke.cjs','src/main.js','src/component.bundle.js']:
                file=root/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_text('baseline')
            initial=acceptance.source_fingerprint(root)
            (root/'verification').mkdir();(root/'verification/report.json').write_text('runtime evidence')
            self.assertEqual(acceptance.source_fingerprint(root),initial)
            for name in ['package.json','scripts/electron-smoke.cjs','src/main.js','src/component.bundle.js']:
                file=root/name;file.write_text('changed')
                self.assertNotEqual(acceptance.source_fingerprint(root),initial)
                file.write_text('baseline')
                self.assertEqual(acceptance.source_fingerprint(root),initial)
    def test_rejects_linked_acceptance_input(self):
        with tempfile.TemporaryDirectory(prefix='iris-acceptance-link-') as temporary:
            root=Path(temporary);(root/'scripts').mkdir();(root/'src').mkdir();(root/'package.json').write_text('{}');(root/'scripts/electron-smoke.cjs').write_text('test')
            (root/'outside.js').write_text('outside');(root/'src/linked.js').symlink_to(root/'outside.js')
            with self.assertRaisesRegex(ValueError,'Redirected'):
                acceptance.source_fingerprint(root)

if __name__=='__main__':
    unittest.main()
