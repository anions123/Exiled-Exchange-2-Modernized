"""Integration tests with real Git merges in disposable local repositories."""
import json
import os
import tempfile
import unittest
from pathlib import Path

from sync_upstream import MANIFESTS, git, prepare_merge


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.previous = Path.cwd()
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(os.chdir, self.previous)
        os.chdir(self.temp.name)
        git("init", "--initial-branch=modernized")
        git("config", "user.name", "Sync Test")
        git("config", "user.email", "test@example.invalid")
        for path in MANIFESTS:
            file = Path(path)
            file.parent.mkdir(exist_ok=True)
            data = {"name": "upstream", "version": "1.0.0"}
            if path.endswith("package-lock.json"):
                data["packages"] = {"": dict(data)}
            else:
                data["dependencies"] = {"original": "1"}
            file.write_text(json.dumps(data, indent=2) + "\n")
        Path("README.md").write_text("upstream readme\n")
        Path("feature.txt").write_text("original\n")
        Path("main/electron-builder.yml").write_text("publish: upstream\n")
        git("add", ".")
        git("commit", "-m", "Upstream base")
        self.base = git("rev-parse", "HEAD")
        git("branch", "upstream")
        for path in MANIFESTS:
            file = Path(path)
            data = json.loads(file.read_text())
            data.update(name="modernized", version="2.0.0")
            if path.endswith("package-lock.json"):
                data["packages"][""].update(name="modernized", version="2.0.0")
            file.write_text(json.dumps(data, indent=2) + "\n")
        Path("README.md").write_text("fork documentation\n")
        Path("main/electron-builder.yml").write_text("publish: fork\n")
        git("add", ".")
        git("commit", "-m", "Fork customization")
        self.fork = git("rev-parse", "HEAD")

    def upstream(self, edit):
        git("switch", "upstream")
        edit()
        git("add", ".")
        git("commit", "-m", "New upstream release")
        sha = git("rev-parse", "HEAD")
        git("switch", "modernized")
        return sha

    def version_bump(self):
        for path in MANIFESTS:
            file = Path(path)
            data = json.loads(file.read_text())
            data["version"] = "1.0.1"
            if path.endswith("package-lock.json"):
                data["packages"][""]["version"] = "1.0.1"
            file.write_text(json.dumps(data, indent=2) + "\n")
        Path("README.md").write_text("upstream readme version 1.0.1\n")

    def test_release_bump_preserves_fork_and_merges_bugfix(self):
        def edit():
            self.version_bump()
            Path("bugfix.txt").write_text("fixed\n")

        sha = self.upstream(edit)
        result = prepare_merge(sha)
        self.assertEqual(result.status, "clean")
        self.assertEqual(set(result.details), {"README.md", *MANIFESTS})
        self.assertEqual(git("rev-parse", "HEAD^1"), self.fork)
        self.assertEqual(git("rev-parse", "HEAD^2"), sha)
        self.assertEqual(Path("bugfix.txt").read_text(), "fixed\n")
        self.assertEqual(Path("README.md").read_text(), "fork documentation\n")
        for path in MANIFESTS:
            self.assertEqual(json.loads(Path(path).read_text())["version"], "2.0.0")
        self.assertEqual(prepare_merge(sha).status, "current")

    def test_conflicting_dependency_changes_are_not_discarded(self):
        def edit():
            self.version_bump()
            manifest = Path("main/package.json")
            data = json.loads(manifest.read_text())
            data["dependencies"]["new"] = "1"
            manifest.write_text(json.dumps(data, indent=2) + "\n")

        result = prepare_merge(self.upstream(edit))
        self.assertEqual(result.status, "blocked")
        self.assertIn("main/package.json", result.details)
        self.assertEqual(git("rev-parse", "HEAD"), self.fork)
        self.assertEqual(git("status", "--porcelain"), "")

    def test_normal_source_conflict_aborts(self):
        Path("feature.txt").write_text("fork feature\n")
        git("add", ".")
        git("commit", "-m", "Fork feature")
        before = git("rev-parse", "HEAD")
        result = prepare_merge(self.upstream(lambda: Path("feature.txt").write_text("upstream feature\n")))
        self.assertEqual(result.status, "blocked")
        self.assertIn("feature.txt", result.details)
        self.assertEqual(git("rev-parse", "HEAD"), before)
        self.assertEqual(git("status", "--porcelain"), "")

    def test_protected_workflow_change_aborts_even_without_conflict(self):
        def edit():
            path = Path(".github/workflows/release.yml")
            path.parent.mkdir(parents=True)
            path.write_text("name: upstream release\n")

        result = prepare_merge(self.upstream(edit))
        self.assertEqual(result.status, "blocked")
        self.assertIn(".github/workflows/release.yml", result.details)
        self.assertEqual(git("rev-parse", "HEAD"), self.fork)
        self.assertEqual(git("status", "--porcelain"), "")

    def test_nonconflicting_dependency_change_is_preserved(self):
        def edit():
            manifest = Path("main/package.json")
            data = json.loads(manifest.read_text())
            data["dependencies"]["new"] = "1"
            manifest.write_text(json.dumps(data, indent=2) + "\n")

        result = prepare_merge(self.upstream(edit))
        self.assertEqual(result.status, "clean")
        data = json.loads(Path("main/package.json").read_text())
        self.assertEqual(data["name"], "modernized")
        self.assertEqual(data["dependencies"]["new"], "1")


if __name__ == "__main__":
    unittest.main()
