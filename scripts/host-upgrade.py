"""Preview or apply a backed-up host-code upgrade; never modifies QQ entry files."""
from __future__ import annotations
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import uuid

REQUIRED = ('src/main.js', 'src/preload.js', 'src/lq.bundle.js', 'src/component.bundle.js')
EXCLUDED = {'data', 'plugins', 'logs', 'node_modules', '__pycache__'}

def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()

def direct(file):
    file = Path(file).absolute()
    if file.is_symlink() or file.resolve() != file:
        raise ValueError('Redirected path: ' + str(file))
    return file

def relative_name(name):
    if not isinstance(name, str) or '\\' in name:
        raise ValueError('Invalid code path')
    parts = PurePosixPath(name).parts
    if not name or PurePosixPath(name).is_absolute() or PurePosixPath(name).as_posix() != name or not parts or any(part in ('..', '.') or ':' in part for part in parts):
        raise ValueError('Invalid code path: ' + name)
    if name != 'package.json' and (len(parts) < 2 or parts[0] != 'src'):
        raise ValueError('Not a host code path: ' + name)
    if any(part in EXCLUDED or part.startswith('.') for part in parts):
        raise ValueError('Private/runtime path in host source: ' + name)
    return name

def target_file(target, name):
    relative_name(name)
    file = direct(Path(target) / name)
    if not file.is_relative_to(Path(target)) or file == Path(target):
        raise ValueError('Code target escaped host root')
    return file

def qq_running():
    if os.name != 'nt':
        return False
    result = subprocess.run(['tasklist', '/FI', 'IMAGENAME eq QQ.exe', '/FO', 'CSV', '/NH'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    return b'"qq.exe"' in result.stdout.lower()

def ensure_stopped():
    if qq_running():
        raise RuntimeError('QQ is running. Exit QQ normally before updating or rolling back host files.')

def atomic_copy(source, target):
    target = direct(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + '.iris-upgrade-' + uuid.uuid4().hex + '.tmp')
    try:
        shutil.copyfile(source, temp)
        os.replace(temp, target)
    finally:
        if temp.exists():
            direct(temp).unlink()

def save_json(file, value):
    file = direct(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    temp = file.with_name(file.name + '.tmp-' + uuid.uuid4().hex)
    try:
        temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        os.replace(temp, file)
    finally:
        if temp.exists():
            direct(temp).unlink()

def plan_upgrade(source, target):
    source, target = direct(source), direct(target)
    if source == target or source.is_relative_to(target) or target.is_relative_to(source):
        raise ValueError('Source and host target must be separate non-nested directories')
    package = json.loads((source / 'package.json').read_text(encoding='utf-8-sig'))
    installed = json.loads((target / 'package.json').read_text(encoding='utf-8-sig'))
    if package.get('name') != 'irisloader' or installed.get('name') not in ('irisloader', 'mqga'):
        raise ValueError('Source or target is not an identified IrisLoader-compatible host')
    names = ['package.json']
    for directory, folders, files in os.walk(source / 'src', followlinks=False):
        for folder in folders:
            direct(Path(directory) / folder)
        for name in files:
            file = direct(Path(directory) / name)
            relative = file.relative_to(source).as_posix()
            relative_name(relative)
            names.append(relative)
    for required in REQUIRED:
        if required not in names or not (source / required).stat().st_size:
            raise ValueError('Missing/empty runtime artifact: ' + required)
    entries = []
    for name in sorted(set(names)):
        file = target_file(target, name)
        if file.exists() and not file.is_file():
            raise ValueError('Host file path is occupied by a directory: ' + str(file))
        entries.append({'path': name, 'existed': file.exists(), 'previousSHA256': sha(file) if file.exists() else None, 'installedSHA256': sha(source / name)})
    return {'source': str(source), 'target': str(target), 'fromVersion': installed.get('version'), 'toVersion': package.get('version'), 'entries': entries}

def apply_upgrade(source, target, backup_root):
    ensure_stopped()
    plan = plan_upgrade(source, target)
    source, target, backup_root = direct(source), direct(target), direct(backup_root)
    if backup_root == target or backup_root.is_relative_to(target):
        raise ValueError('Backups must be outside the active host')
    receipt_dir = backup_root / ('host-' + datetime.now().strftime('%Y%m%d-%H%M%S') + '-' + uuid.uuid4().hex[:8])
    receipt_dir.mkdir(parents=True, exist_ok=False)
    receipt_file = receipt_dir / 'receipt.json'
    receipt = {**plan, 'format': 1, 'status': 'backed-up', 'createdAt': datetime.now(timezone.utc).isoformat(), 'applied': []}
    for entry in receipt['entries']:
        file = target_file(target, entry['path'])
        if entry['existed']:
            saved = receipt_dir / 'files' / entry['path']
            saved.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, saved)
            if sha(saved) != entry['previousSHA256'] or sha(file) != entry['previousSHA256']:
                raise RuntimeError('Host changed during backup: ' + entry['path'])
    save_json(receipt_file, receipt)
    ensure_stopped()
    try:
        for entry in receipt['entries']:
            file = target_file(target, entry['path'])
            current = sha(file) if file.exists() else None
            if current != entry['previousSHA256'] or sha(source / entry['path']) != entry['installedSHA256']:
                raise RuntimeError('File changed after planning: ' + entry['path'])
            # Persist intent before replacement; interrupted writes can be examined/recovered.
            receipt['applied'].append(entry['path'])
            save_json(receipt_file, receipt)
            atomic_copy(source / entry['path'], file)
            if sha(file) != entry['installedSHA256']:
                raise RuntimeError('Installed hash mismatch: ' + entry['path'])
        receipt['status'] = 'installed-awaiting-restart'
        save_json(receipt_file, receipt)
    except Exception as error:
        failures = []
        for entry in reversed(receipt['entries']):
            if entry['path'] not in receipt['applied']:
                continue
            try:
                restore_entry(receipt_dir, target, entry)
            except Exception as rollback:
                failures.append(entry['path'] + ': ' + str(rollback))
        receipt['status'] = 'rollback-incomplete' if failures else 'rolled-back'
        receipt['error'] = str(error)
        receipt['rollbackErrors'] = failures
        save_json(receipt_file, receipt)
        raise
    return receipt_file

def restore_entry(receipt_dir, target, entry):
    file = target_file(target, entry['path'])
    current = sha(file) if file.exists() else None
    if current == entry['previousSHA256']:
        return
    if current != entry['installedSHA256']:
        raise RuntimeError('Later edits detected; refusing to overwrite: ' + entry['path'])
    if entry['existed']:
        saved = direct(receipt_dir / 'files' / entry['path'])
        if sha(saved) != entry['previousSHA256']:
            raise RuntimeError('Backup hash mismatch: ' + entry['path'])
        atomic_copy(saved, file)
    else:
        # file is a verified code path with the exact installed hash, not user data.
        file.unlink()

def load_receipt(receipt_file):
    receipt_file = direct(receipt_file)
    receipt = json.loads(receipt_file.read_text(encoding='utf-8-sig'))
    if receipt.get('format') != 1 or not isinstance(receipt.get('entries'), list):
        raise ValueError('Invalid host upgrade receipt')
    if receipt.get('status') not in {'backed-up', 'installed-awaiting-restart', 'rollback-incomplete', 'rolled-back', 'restoring', 'restored'}:
        raise ValueError('Invalid host upgrade receipt status')
    if not isinstance(receipt.get('target'), str) or not Path(receipt['target']).is_absolute():
        raise ValueError('Receipt target must be an absolute host path')
    target = direct(receipt['target'])
    seen = set()
    for entry in receipt['entries']:
        if not isinstance(entry, dict) or not isinstance(entry.get('path'), str):
            raise ValueError('Invalid receipt code entry')
        target_file(target, entry['path'])
        if entry['path'] in seen or not isinstance(entry.get('existed'), bool):
            raise ValueError('Duplicate/invalid receipt code entry')
        if not isinstance(entry.get('installedSHA256'), str) or not re.fullmatch(r'[a-f0-9]{64}', entry['installedSHA256']):
            raise ValueError('Invalid installed hash in receipt')
        previous = entry.get('previousSHA256')
        if entry['existed']:
            if not isinstance(previous, str) or not re.fullmatch(r'[a-f0-9]{64}', previous):
                raise ValueError('Invalid previous hash in receipt')
        elif previous is not None:
            raise ValueError('New file cannot have a previous hash')
        seen.add(entry['path'])
        if entry['existed']:
            saved = direct(receipt_file.parent / 'files' / entry['path'])
            if sha(saved) != entry['previousSHA256']:
                raise ValueError('Backup hash mismatch: ' + entry['path'])
    applied = receipt.get('applied', [])
    if not isinstance(applied, list) or any(not isinstance(name, str) for name in applied) or len(applied) != len(set(applied)) or any(name not in seen for name in applied):
        raise ValueError('Invalid applied code list')
    return receipt_file, receipt, target

def rollback(receipt_file, apply=False):
    receipt_file, receipt, target = load_receipt(receipt_file)
    entries = [entry for entry in receipt['entries'] if entry['path'] in receipt.get('applied', [])]
    for entry in entries:
        file = target_file(target, entry['path'])
        current = sha(file) if file.exists() else None
        if current not in (entry['installedSHA256'], entry['previousSHA256']):
            raise RuntimeError('Later edits detected; refusing rollback: ' + entry['path'])
    if not apply:
        return {'target': str(target), 'files': len(entries), 'status': receipt['status'], 'preview': True}
    ensure_stopped()
    for entry in reversed(entries):
        restore_entry(receipt_file.parent, target, entry)
        receipt.setdefault('restored', [])
        if entry['path'] not in receipt['restored']:
            receipt['restored'].append(entry['path'])
        receipt['status'] = 'restoring'
        save_json(receipt_file, receipt)
    receipt['status'] = 'restored'
    save_json(receipt_file, receipt)
    return {'target': str(target), 'status': 'restored', 'receipt': str(receipt_file)}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='operation', required=True)
    upgrade = sub.add_parser('upgrade')
    upgrade.add_argument('--source', type=Path, default=Path(__file__).resolve().parents[1])
    upgrade.add_argument('--target', type=Path, required=True)
    upgrade.add_argument('--backup-root', type=Path, default=Path(__file__).resolve().parents[1] / 'deployment-backups')
    upgrade.add_argument('--apply', action='store_true')
    restore = sub.add_parser('rollback')
    restore.add_argument('--receipt', type=Path, required=True)
    restore.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if args.operation == 'upgrade':
        result = {'receipt': str(apply_upgrade(args.source, args.target, args.backup_root))} if args.apply else {**plan_upgrade(args.source, args.target), 'preview': True, 'qqRunning': qq_running()}
    else:
        result = rollback(args.receipt, args.apply)
    print(json.dumps(result, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
