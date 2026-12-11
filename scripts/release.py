"""Build, test and package the IrisLoader host; never deploy or modify QQ."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath, PureWindowsPath
import re
import runpy
import subprocess
import sys
import tempfile
import zipfile

DIRECTORIES = ("src", "examples", "sdk", "schemas", "scripts", "docs", "tests")
ROOT_FILES = ("package.json", "package-lock.json", "README.md", "NOTICE.md", "LICENSE")
EXCLUDED = {"node_modules", "data", "logs", "plugins", "release", "receipts", "deployment-backups", "repair-backups", "__pycache__"}
REQUIRED = ("src/main.js", "src/preload.js", "src/lq.bundle.js", "src/component.bundle.js", "scripts/build.cjs")

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def package_version(root: Path) -> str:
    package = json.loads((root / "package.json").read_text(encoding="utf-8-sig"))
    lock = json.loads((root / "package-lock.json").read_text(encoding="utf-8-sig"))
    version = package.get("version", "")
    if package.get("name") != "irisloader" or not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version):
        raise ValueError("Invalid IrisLoader package identity")
    for identity in (lock, lock.get("packages", {}).get("", {})):
        if identity.get("name") != "irisloader" or identity.get("version") != version:
            raise ValueError("package.json and package-lock.json identities differ")
    return version

def collect_files(root: Path) -> dict[str, bytes]:
    root = root.resolve()
    files: dict[str, bytes] = {}
    def add(file: Path) -> None:
        if file.is_symlink() or file.resolve() != file.absolute():
            raise ValueError("Linked release source is not allowed: " + str(file))
        relative = file.relative_to(root).as_posix()
        if file.is_file():
            files[relative] = file.read_bytes()
    for name in ROOT_FILES:
        add(root / name)
        if name not in files:
            raise ValueError("Missing release file: " + name)
    def visit(directory: Path) -> None:
        if directory.is_symlink() or directory.resolve() != directory.absolute():
            raise ValueError("Linked release directory: " + str(directory))
        for child in sorted(directory.iterdir()):
            if child.name.startswith(".") or child.name in EXCLUDED or child.suffix in {".pyc", ".tmp", ".log", ".zip"} or child.name.endswith("~"):
                continue
            if child.is_symlink():
                raise ValueError("Linked release source: " + str(child))
            if child.is_dir():
                visit(child)
            else:
                add(child)
    for name in DIRECTORIES:
        directory = root / name
        if not directory.is_dir():
            raise ValueError("Missing release directory: " + name)
        visit(directory)
    for name in REQUIRED:
        if not files.get(name):
            raise ValueError("Missing or empty runtime artifact: " + name)
    return dict(sorted(files.items()))

def parse_tests(output: bytes) -> dict[str, int]:
    text = output.decode("utf-8", errors="replace")
    counts = {}
    for name in ("tests", "pass", "fail", "cancelled", "skipped", "todo"):
        values = re.findall(r"^# " + name + r" (\d+)\s*$", text, re.MULTILINE)
        if len(values) != 1:
            raise ValueError("Missing or ambiguous TAP total: " + name)
        counts[name] = int(values[0])
    if counts["tests"] < 1 or counts["pass"] != counts["tests"] or any(counts[key] for key in ("fail", "cancelled", "skipped", "todo")):
        raise ValueError("Release requires all Node tests passing without skips")
    return counts

def verify_archive(archive: Path) -> dict:
    with zipfile.ZipFile(archive) as package:
        names = package.namelist()
        if len(names) != len(set(names)) or package.testzip() is not None:
            raise ValueError("Invalid ZIP or duplicate entries")
        for name in names:
            if name.startswith("/") or "\\" in name or any(part in {"..", ".", ""} or ":" in part for part in name.split("/")):
                raise ValueError("Unsafe ZIP path: " + name)
            entry = package.getinfo(name)
            kind = (entry.external_attr >> 16) & 0o170000
            if entry.is_dir() or kind not in (0, 0o100000):
                raise ValueError("Non-regular ZIP entry: " + name)
        required_files = set(ROOT_FILES) | set(REQUIRED) | {"SHA256SUMS.json", "release-info.json", "verification/release-tests.log"}
        if not required_files.issubset(names):
            raise ValueError("Release archive missing required files")
        manifest = json.loads(package.read("SHA256SUMS.json"))
        if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), list):
            raise ValueError("Invalid release file manifest")
        records = manifest["files"]
        for record in records:
            if not isinstance(record, dict) or not isinstance(record.get("path"), str) or type(record.get("bytes")) is not int or record["bytes"] < 0 or not isinstance(record.get("sha256"), str) or not re.fullmatch(r"[a-f0-9]{64}", record["sha256"]):
                raise ValueError("Invalid release manifest record")
        if set(names) != {record["path"] for record in records} | {"SHA256SUMS.json"} or len(records) != len({record["path"] for record in records}):
            raise ValueError("ZIP file set differs from manifest")
        for record in records:
            content = package.read(record["path"])
            if len(content) != record["bytes"] or digest(content) != record["sha256"]:
                raise ValueError("ZIP hash mismatch: " + record["path"])
        info = json.loads(package.read("release-info.json"))
        identity = json.loads(package.read("package.json").decode("utf-8-sig"))
        lock = json.loads(package.read("package-lock.json").decode("utf-8-sig"))
        if not isinstance(info, dict) or info.get("name") != "IrisLoader" or not isinstance(identity, dict) or identity.get("name") != "irisloader":
            raise ValueError("Invalid release package identity")
        if identity.get("main") not in ("./src/main.js", "src/main.js"):
            raise ValueError("Invalid release package entry point")
        version = identity.get("version")
        if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version) or info.get("version") != version:
            raise ValueError("Release metadata and package version differ")
        if not isinstance(lock, dict) or not isinstance(lock.get("packages"), dict):
            raise ValueError("Invalid release lockfile identity")
        for item in (lock, lock["packages"].get("", {})):
            if not isinstance(item, dict) or item.get("name") != "irisloader" or item.get("version") != version:
                raise ValueError("Release package and lockfile version differ")
        if info.get("engines") != ["legacy", "component"]:
            raise ValueError("Invalid release engine identity")
        counts = info.get("tests")
        if not isinstance(counts, dict) or any(type(counts.get(key)) is not int for key in ("tests", "pass", "fail", "cancelled", "skipped", "todo")) or counts["tests"] < 1 or counts["pass"] != counts["tests"] or any(counts[key] for key in ("fail", "cancelled", "skipped", "todo")):
            raise ValueError("Release lacks a complete passing release test record")
        if parse_tests(package.read("verification/release-tests.log")) != counts:
            raise ValueError("Release TAP totals differ from release metadata")
        for name in REQUIRED:
            if not package.getinfo(name).file_size:
                raise ValueError("Empty runtime artifact in release: " + name)
        evidence_name = "verification/electron-smoke.json"
        claimed = info.get("realElectronValidated", False)
        if type(claimed) is not bool:
            raise ValueError("Invalid Electron validation flag")
        if claimed:
            if evidence_name not in names or "scripts/electron-smoke.cjs" not in names:
                raise ValueError("Missing Electron acceptance evidence")
            report = json.loads(package.read(evidence_name))
            if not isinstance(report, dict) or not isinstance(report.get("runId"), str) or not report["runId"]:
                raise ValueError("Invalid Electron acceptance report identity")
            acceptance = runpy.run_path(str(Path(__file__).resolve().with_name("test-electron.py")))
            inputs = [[item["path"], item["sha256"]] for item in records
                      if item["path"] in ("package.json", "scripts/electron-smoke.cjs") or item["path"].startswith("src/")]
            hashes = {acceptance["fingerprint_records"](inputs),
                      acceptance["fingerprint_records"](inputs, key=lambda name: PureWindowsPath(name)),
                      acceptance["fingerprint_records"](inputs, key=lambda name: PurePosixPath(name))}
            if report.get("sourceSHA256") not in hashes:
                raise ValueError("Electron evidence source does not match archive contents")
            acceptance["validate"](report, report["runId"], report["sourceSHA256"])
            expected = {"version": report["versions"]["electron"], "checks": len(report["checks"]), "sourceSHA256": report["sourceSHA256"]}
            if info.get("electron") != expected:
                raise ValueError("Electron release summary differs from acceptance evidence")
        elif evidence_name in names or "electron" in info:
            raise ValueError("Electron evidence contradicts release validation flag")
        return info

def create_archive(root: Path, output: Path, build_log: bytes, test_log: bytes, electron_report: dict | None = None) -> Path:
    version = package_version(root)
    counts = parse_tests(test_log)
    files = collect_files(root)
    source_records = [{"path": name, "sha256": digest(content)} for name, content in files.items()]
    source_hash = digest(json.dumps(source_records, separators=(",", ":")).encode())
    info = {"name": "IrisLoader", "version": version, "sourceSHA256": source_hash,
            "engines": ["legacy", "component"], "tests": counts, "liveQQValidated": False,
            "validation": "Node tests, mocked Electron/DOM, native module fixtures; not a live QQ acceptance test"}
    info["realElectronValidated"] = False
    if electron_report is not None:
        acceptance = runpy.run_path(str(Path(__file__).resolve().with_name("test-electron.py")))
        acceptance["validate"](electron_report, electron_report.get("runId"), acceptance["source_fingerprint"](root))
        info["realElectronValidated"] = True
        info["electron"] = {"version": electron_report["versions"]["electron"], "checks": len(electron_report["checks"]), "sourceSHA256": electron_report["sourceSHA256"]}
        files["verification/electron-smoke.json"] = (json.dumps(electron_report, ensure_ascii=False, indent=2) + "\n").encode()
    files["verification/release-build.log"] = build_log
    files["verification/release-tests.log"] = test_log
    files["release-info.json"] = (json.dumps(info, ensure_ascii=False, indent=2) + "\n").encode()
    manifest = {"files": [{"path": name, "bytes": len(content), "sha256": digest(content)} for name, content in sorted(files.items())]}
    files["SHA256SUMS.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / ("IrisLoader-" + version + "-" + source_hash[:12] + ("-electron" if electron_report is not None else "") + "-host.zip")
    if archive.exists():
        existing = verify_archive(archive)
        if existing != info:
            raise ValueError("Existing release identity differs; no overwrite: " + str(archive))
        return archive
    with tempfile.NamedTemporaryFile(dir=output, suffix=".zip", delete=False) as temporary:
        staged = Path(temporary.name)
    try:
        with zipfile.ZipFile(staged, "w", compression=zipfile.ZIP_DEFLATED) as package:
            for name, content in sorted(files.items()):
                entry = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.external_attr = 0o100644 << 16
                package.writestr(entry, content)
        verify_archive(staged)
        if archive.exists():
            raise ValueError("A release appeared during packaging; not overwritten")
        staged.replace(archive)
    finally:
        staged.unlink(missing_ok=True)
    return archive

def run_command(arguments: list[str], root: Path, log: Path) -> bytes:
    with log.open("wb") as stream:
        result = subprocess.run(arguments, cwd=root, stdout=stream, stderr=subprocess.STDOUT, check=False)
    output = log.read_bytes()
    if result.returncode:
        raise RuntimeError("Release check failed: " + " ".join(arguments) + "; see " + str(log))
    return output

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--electron", type=Path, help="Run real Electron acceptance after the build before packaging")
    arguments = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    package_version(root)
    evidence = root / "verification"
    evidence.mkdir(exist_ok=True)
    run_command([sys.executable, "-I", "tests/electron_acceptance_test.py", "-v"], root, evidence / "release-acceptance-tests.log")
    run_command([sys.executable, "-I", "tests/install_release_test.py", "-v"], root, evidence / "release-install-tests.log")
    run_command([sys.executable, "-I", "tests/host_upgrade_test.py", "-v"], root, evidence / "release-upgrade-tests.log")
    run_command([sys.executable, "-I", "tests/release_test.py", "-v"], root, evidence / "release-packaging-tests.log")
    run_command(["node", "node_modules/typescript/bin/tsc", "-p", "sdk/tsconfig.json"], root, evidence / "release-sdk.log")
    build = run_command(["node", "scripts/build.cjs"], root, evidence / "release-build.log")
    for artifact in REQUIRED[:4]:
        run_command(["node", "--check", artifact], root, evidence / "release-syntax.log")
    tests = sorted(str(path.relative_to(root)) for path in (root / "tests").glob("*.test.cjs"))
    test_log = run_command(["node", "--test", "--test-concurrency=1", "--test-reporter=tap", *tests], root, evidence / "release-tests.log")
    electron_report = None
    if arguments.electron:
        run_command([sys.executable, "-I", "scripts/test-electron.py", "--electron", str(arguments.electron.resolve(strict=True))], root, evidence / "release-electron.log")
        electron_report = json.loads((evidence / "electron-smoke.json").read_text(encoding="utf-8"))
    archive = create_archive(root, arguments.out or root / "release", build, test_log, electron_report)
    print(json.dumps({"archive": str(archive), "sha256": digest(archive.read_bytes()), "validation": verify_archive(archive)}, ensure_ascii=False))

if __name__ == "__main__":
    main()
