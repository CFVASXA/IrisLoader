"""Run isolated real Electron acceptance, without using QQ or trusting a stale report."""
import argparse
import hashlib
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import uuid

REQUIRED = {
    'legacy-main-loaded', 'component-main-loaded', 'real-sandbox-preload-and-both-renderers',
    'component-data-crossed-ipc', 'page-has-no-node-require', 'settings-sidebar-created',
    'settings-component-list', 'settings-legacy-list', 'settings-content-visible',
    'disable-disposes-dom', 'legacy-dom-survives-component-disable', 'reenable-creates-one-dom',
    'management-hot-reload-enable', 'management-hot-reload-disable', 'management-targeted-reload',
    'reload-creates-one-dom', 'management-uninstall', 'uninstall-disposes-dom',
    'management-recovery-listed', 'management-restore-stays-disabled', 'restored-component-not-executed',
    'restored-component-reenable', 'legacy-survives-management-cycle',
    'file-watch-updates-real-renderer', 'file-watch-does-not-duplicate-dom',
}

def fingerprint_records(records, key=None):
    ordered = sorted(records, key=lambda row: key(row[0]) if key else row[0])
    return hashlib.sha256(json.dumps(ordered,separators=(',',':')).encode()).hexdigest()

def source_fingerprint(root):
    root=Path(root).resolve()
    files=[root/'package.json', root/'scripts/electron-smoke.cjs']
    files.extend(path for path in (root/'src').rglob('*') if path.is_file())
    records=[]
    for file in sorted(files):
        if file.is_symlink() or file.resolve()!=file.absolute():
            raise ValueError('Redirected acceptance source: '+str(file))
        records.append([file.relative_to(root).as_posix(),hashlib.sha256(file.read_bytes()).hexdigest()])
    return fingerprint_records(records)

def validate(report, run_id, source_hash):
    if not isinstance(report,dict) or report.get('name')!='IrisLoader' or report.get('test')!='real-electron':
        raise ValueError('Invalid Electron acceptance report')
    if report.get('runId')!=run_id or report.get('sourceSHA256')!=source_hash or report.get('passed') is not True or report.get('errors')!=[]:
        raise ValueError('Electron acceptance failed or report source/run identity differs')
    checks=report.get('checks')
    if not isinstance(checks,list) or any(not isinstance(check,dict) or not isinstance(check.get('name'),str) for check in checks):
        raise ValueError('Malformed Electron acceptance checks')
    names=[check['name'] for check in checks]
    if len(names)!=len(set(names)) or not REQUIRED.issubset(names) or any(check.get('passed') is not True for check in checks):
        raise ValueError('Electron acceptance checks are missing, duplicated or unsuccessful')
    versions=report.get('versions')
    if not isinstance(versions,dict) or not isinstance(versions.get('electron'),str) or not versions['electron']:
        raise ValueError('Incomplete real Electron runtime version')
    try:
        started=datetime.fromisoformat(report['startedAt'].replace('Z','+00:00'))
        completed=datetime.fromisoformat(report['completedAt'].replace('Z','+00:00'))
        if started.tzinfo is None or completed.tzinfo is None or completed<started:
            raise ValueError('Invalid acceptance timestamps')
    except (KeyError,TypeError,AttributeError) as error:
        raise ValueError('Incomplete acceptance timestamps') from error
    return report

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--electron', type=Path, required=True, help='Path to an installed Electron executable')
    args = parser.parse_args()
    executable = args.electron.resolve(strict=True)
    root = Path(__file__).resolve().parents[1]
    evidence = root / 'verification'
    evidence.mkdir(exist_ok=True)
    source_hash=source_fingerprint(root)
    run_id = str(uuid.uuid4())
    env = dict(os.environ)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    env['IRIS_SMOKE_RUN_ID'] = run_id
    env['IRIS_SMOKE_SOURCE_SHA256']=source_hash
    with (evidence / 'electron-smoke-stdout.log').open('wb') as out, (evidence / 'electron-smoke-stderr.log').open('wb') as err:
        result = subprocess.run([str(executable), str(root / 'scripts/electron-smoke.cjs')], cwd=root, env=env, stdout=out, stderr=err, timeout=60)
    if source_fingerprint(root)!=source_hash:
        raise RuntimeError('Host source changed during Electron acceptance; rerun required')
    report = validate(json.loads((evidence / 'electron-smoke.json').read_text(encoding='utf-8')), run_id, source_hash)
    if result.returncode:
        raise RuntimeError('Electron exited unsuccessfully: ' + str(result.returncode))
    print(json.dumps({'passed': True, 'runId': run_id, 'sourceSHA256':source_hash, 'electron': report['versions']['electron'], 'checks': len(report['checks']), 'report': str(evidence / 'electron-smoke.json')}, ensure_ascii=False))

if __name__ == '__main__':
    main()
