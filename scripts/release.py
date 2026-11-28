"""Build, test and package the IrisLoader host; never deploy or modify QQ."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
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
            if name.startswith("/") or "\\" in name or any(part in {"..", ""} for part in name.split("/")):
                raise ValueError("Unsafe ZIP path: " + name)
        manifest = json.loads(package.read("SHA256SUMS.json"))
        records = manifest["files"]
        if set(names) != {record["path"] for record in records} | {"SHA256SUMS.json"} or len(records) != len({record["path"] for record in records}):
            raise ValueError("ZIP file set differs from manifest")
        for record in records:
            content = package.read(record["path"])
            if len(content) != record["bytes"] or digest(content) != record["sha256"]:
                raise ValueError("ZIP hash mismatch: " + record["path"])
        return json.loads(package.read("release-info.json"))

def create_archive(root: Path, output: Path, build_log: bytes, test_log: bytes) -> Path:
    version = package_version(root)
    counts = parse_tests(test_log)
    files = collect_files(root)
    source_records = [{"path": name, "sha256": digest(content)} for name, content in files.items()]
    source_hash = digest(json.dumps(source_records, separators=(",", ":")).encode())
    info = {"name": "IrisLoader", "version": version, "sourceSHA256": source_hash,
            "engines": ["legacy", "component"], "tests": counts, "liveQQValidated": False,
            "validation": "Node tests, mocked Electron/DOM, native module fixtures; not a live QQ acceptance test"}
    files["verification/release-build.log"] = build_log
    files["verification/release-tests.log"] = test_log
    files["release-info.json"] = (json.dumps(info, ensure_ascii=False, indent=2) + "\n").encode()
    manifest = {"files": [{"path": name, "bytes": len(content), "sha256": digest(content)} for name, content in sorted(files.items())]}
    files["SHA256SUMS.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / ("IrisLoader-" + version + "-" + source_hash[:12] + "-host.zip")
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
    arguments = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    package_version(root)
    evidence = root / "verification"
    evidence.mkdir(exist_ok=True)
    run_command([sys.executable, "-I", "tests/release_test.py", "-v"], root, evidence / "release-packaging-tests.log")
    run_command(["node", "node_modules/typescript/bin/tsc", "-p", "sdk/tsconfig.json"], root, evidence / "release-sdk.log")
    build = run_command(["node", "scripts/build.cjs"], root, evidence / "release-build.log")
    for artifact in REQUIRED[:4]:
        run_command(["node", "--check", artifact], root, evidence / "release-syntax.log")
    tests = sorted(str(path.relative_to(root)) for path in (root / "tests").glob("*.test.cjs"))
    test_log = run_command(["node", "--test", "--test-isolation=none", "--test-concurrency=1", "--test-reporter=tap", *tests], root, evidence / "release-tests.log")
    archive = create_archive(root, arguments.out or root / "release", build, test_log)
    print(json.dumps({"archive": str(archive), "sha256": digest(archive.read_bytes()), "validation": verify_archive(archive)}, ensure_ascii=False))

if __name__ == "__main__":
    main()
