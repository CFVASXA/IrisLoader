"""Install a verified IrisLoader release archive using the backed-up host-code transaction."""
from __future__ import annotations
import argparse
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import zipfile

SCRIPTS = Path(__file__).resolve().parent
# Only execute the trusted local tooling, never scripts from the supplied archive.
RELEASE = runpy.run_path(str(SCRIPTS / 'release.py'))
UPGRADE = runpy.run_path(str(SCRIPTS / 'host-upgrade.py'))

@contextmanager
def verified_source(archive, expected_sha256=None):
    archive = UPGRADE['direct'](archive)
    data = archive.read_bytes()
    actual = hashlib.sha256(data).hexdigest()
    if expected_sha256 is not None and actual.lower() != expected_sha256.lower():
        raise ValueError('Release archive SHA256 does not match the expected download')
    # Work on an immutable captured copy: the original download may be replaced later.
    with tempfile.TemporaryDirectory(prefix='iris-install-release-') as temporary:
        base = Path(temporary)
        captured = base / 'release.zip'
        captured.write_bytes(data)
        info = RELEASE['verify_archive'](captured)
        source = base / 'host'
        source.mkdir()
        with zipfile.ZipFile(captured) as package:
            for name in package.namelist():
                if name != 'package.json' and not name.startswith('src/'):
                    continue
                UPGRADE['relative_name'](name)
                target = source / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(package.read(name))
        yield source, {'archive': str(archive), 'archiveSHA256': actual, 'version': info['version'],
                       'realElectronValidated': info.get('realElectronValidated') is True, 'liveQQValidated': info.get('liveQQValidated') is True}

def install_archive(archive, target, backup_root, apply=False, expected_sha256=None):
    with verified_source(archive, expected_sha256) as (source, provenance):
        if not apply:
            plan = UPGRADE['plan_upgrade'](source, target)
            # The temporary source path is not useful after preview; hashes identify inputs.
            plan.pop('source', None)
            return {**plan, **provenance, 'preview': True, 'qqRunning': UPGRADE['qq_running']()}
        receipt = UPGRADE['apply_upgrade'](source, target, backup_root)
        return {**provenance, 'receipt': str(receipt), 'status': 'installed-awaiting-restart'}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--target', type=Path, required=True)
    parser.add_argument('--sha256', help='Expected SHA256 from the release download record')
    parser.add_argument('--backup-root', type=Path, default=SCRIPTS.parent / 'deployment-backups')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    result = install_archive(args.archive, args.target, args.backup_root, args.apply, args.sha256)
    print(json.dumps(result, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
