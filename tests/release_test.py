"""Isolated release packaging checks; never starts QQ or runs the real build."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location("iris_release", Path(__file__).resolve().parents[1] / "scripts/release.py")
release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(release)
TAP = b"TAP version 13\n# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n"

class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="iris-release-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "source"
        self.root.mkdir()
        package = {"name": "irisloader", "version": "1.2.3-alpha.1"}
        self.put("package.json", json.dumps(package))
        self.put("package-lock.json", json.dumps({**package, "packages": {"": package}}))
        for name in release.ROOT_FILES:
            if not (self.root / name).exists():
                self.put(name, "release text")
        for folder in release.DIRECTORIES:
            (self.root / folder).mkdir(exist_ok=True)
        for name in release.REQUIRED:
            self.put(name, "// runtime artifact\n")
        self.out = self.root.parent / "artifacts"
    def put(self, name, content):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content, encoding="utf-8")
        return file
    def package(self, tap=TAP):
        return release.create_archive(self.root, self.out, b"build ok", tap)
    def test_archive_is_complete_and_excludes_private_files(self):
        for name in ("data/account.json", "plugins/private/main.js", "deployment-backups/receipt.json", "src/data/private.json", "src/logs/debug.txt", "src/node_modules/hidden.js", "src/.env", "src/entry.tmp"):
            self.put(name, "private")
        archive = self.package()
        info = release.verify_archive(archive)
        self.assertEqual(info["tests"]["pass"], 2)
        self.assertFalse(info["liveQQValidated"])
        with zipfile.ZipFile(archive) as package:
            self.assertIn("src/component.bundle.js", package.namelist())
            self.assertNotIn("src/.env", package.namelist())
            self.assertFalse(any("private" in name for name in package.namelist()))
    def test_version_mismatch_cannot_create_release(self):
        self.put("package-lock.json", json.dumps({"name": "irisloader", "version": "other", "packages": {"": {"name": "irisloader", "version": "other"}}}))
        with self.assertRaisesRegex(ValueError, "identities differ"):
            self.package()
        self.assertFalse(self.out.exists())
    def test_failed_missing_or_ambiguous_test_totals_are_rejected(self):
        for output in (b"", TAP.replace(b"# fail 0", b"# fail 1"), TAP.replace(b"# skipped 0", b"# skipped 1"), TAP + b"# tests 2\n"):
            with self.subTest(output=output), self.assertRaises(ValueError):
                self.package(output)
    def test_missing_built_artifact_is_rejected(self):
        (self.root / "src/component.bundle.js").write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "runtime artifact"):
            self.package()
    def test_same_source_reuses_verified_archive_without_overwriting(self):
        first = self.package()
        before = first.read_bytes()
        second = release.create_archive(self.root, self.out, b"another build log", TAP)
        self.assertEqual(first, second)
        self.assertEqual(first.read_bytes(), before)
    def test_changed_source_gets_a_different_archive_name(self):
        first = self.package()
        self.put("src/main.js", "// new runtime\n")
        second = self.package()
        self.assertNotEqual(first, second)
        self.assertTrue(first.is_file())
    def test_modified_archive_content_is_detected(self):
        archive = self.package()
        with zipfile.ZipFile(archive) as package:
            contents = {name: package.read(name) for name in package.namelist()}
        contents["src/main.js"] = b"changed after packaging"
        with zipfile.ZipFile(archive, "w") as package:
            for name, content in contents.items():
                package.writestr(name, content)
        with self.assertRaisesRegex(ValueError, "hash mismatch"):
            release.verify_archive(archive)
    def test_linked_source_file_is_rejected(self):
        target = self.put("outside.txt", "not a release input")
        (self.root / "src/alias.js").symlink_to(target)
        with self.assertRaisesRegex(ValueError, "Linked release source"):
            self.package()

if __name__ == "__main__":
    unittest.main()
