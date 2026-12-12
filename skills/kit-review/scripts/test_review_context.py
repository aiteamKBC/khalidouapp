"""Observable checks for the optional collector, using disposable Git repositories."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("review_context.py")


class ContextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="kit-review-tests-")
        self.container = Path(self.temp.name).resolve()
        self.assertTrue(self.container.is_relative_to(Path(tempfile.gettempdir()).resolve()))
        self.repo = self.container / "repo"
        self.repo.mkdir()
        self.git("init", "-b", "main")
        self.git("config", "user.name", "Kit Review Fixture")
        self.git("config", "user.email", "kit-review@example.invalid")
        self.write("app.txt", "original\n")
        self.git("add", ".")
        self.git("commit", "-m", "fixture baseline")

    def tearDown(self):
        self.assertTrue(self.container.is_relative_to(Path(tempfile.gettempdir()).resolve()))
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), *args], check=True, capture_output=True).stdout

    def write(self, name, content):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def run_context(self, *args, success=True):
        process = subprocess.run([sys.executable, str(SCRIPT), "--repo", str(self.repo), *args], capture_output=True, text=True)
        self.assertEqual(process.returncode, 0 if success else 2)
        return json.loads(process.stdout if success else process.stderr)

    def test_discovers_worktree_and_untracked_without_changing_repository(self):
        self.write("app.txt", "changed\n")
        self.write("new.txt", "new\n")
        head = self.git("rev-parse", "HEAD")
        index = (self.repo / ".git/index").read_bytes()
        result = self.run_context()
        self.assertEqual({row["path"] for row in result["files"]}, {"app.txt", "new.txt"})
        self.assertEqual(head, self.git("rev-parse", "HEAD"))
        self.assertEqual(index, (self.repo / ".git/index").read_bytes())
        self.assertEqual((self.repo / "app.txt").read_text(), "changed\n")
        self.assertFalse(result["tests_executed"])
        self.assertEqual(result["readiness_verdict"], "not_assessed")

    def test_repeated_read_is_stable_and_changed_content_invalidates_identity(self):
        self.write("app.txt", "version one\n")
        first = self.run_context()
        self.assertEqual(first["context_fingerprint"], self.run_context()["context_fingerprint"])
        self.write("app.txt", "version two\n")
        self.assertNotEqual(first["context_fingerprint"], self.run_context()["context_fingerprint"])

    def test_base_comparison_covers_committed_feature_and_working_tree(self):
        self.git("switch", "-c", "feature")
        self.write("src/api.py", "def run(): return 1\n")
        self.git("add", ".")
        self.git("commit", "-m", "feature implementation")
        self.write("src/ui.txt", "pending view\n")
        result = self.run_context("--base", "main", "--path", "src")
        self.assertEqual({row["path"] for row in result["files"]}, {"src/api.py", "src/ui.txt"})
        self.assertTrue(result["base_commit"])

    def test_index_variant_is_visible_when_worktree_undoes_staged_change(self):
        self.write("app.txt", "staged code\n")
        self.git("add", "app.txt")
        self.write("app.txt", "original\n")
        result = self.run_context()
        row = result["files"][0]
        self.assertTrue(row["staged"])
        self.assertTrue(row["index_differs_from_worktree"])
        self.assertTrue(row["index_objects"])
        first = result["context_fingerprint"]
        self.write("app.txt", "different staged code\n")
        self.git("add", "app.txt")
        self.write("app.txt", "original\n")
        self.assertNotEqual(first, self.run_context()["context_fingerprint"])

    def test_sensitive_values_are_not_emitted_or_hashed(self):
        sentinel = "synthetic-secret-never-print-7492"
        self.write(".env", "TOKEN=" + sentinel)
        self.git("add", ".env")
        self.write("signing.key", sentinel)
        result = self.run_context()
        self.assertNotIn(sentinel, json.dumps(result))
        self.assertEqual(result["sensitive_paths_excluded"], 2)
        self.assertTrue(all("sha256" not in row for row in result["files"]))

    def test_scope_reports_other_changes_without_silently_including_them(self):
        self.write("app.txt", "changed\n")
        self.write("other/data.txt", "outside selected review scope\n")
        result = self.run_context("--path", "other")
        self.assertEqual([row["path"] for row in result["files"]], ["other/data.txt"])
        self.assertEqual(result["outside_selected_scope_changes"], 1)

    def test_compact_summary_keeps_identity_and_exposes_truncation(self):
        for number in range(35):
            self.write(f"src/{number:02}.txt", "fixture\n")
        full = self.run_context()
        summary = self.run_context("--summary")
        self.assertEqual(summary["context_fingerprint"], full["context_fingerprint"])
        self.assertEqual(summary["selected_change_count"], 35)
        self.assertEqual(len(summary["listed_files"]), 30)
        self.assertEqual(summary["remaining_file_count"], 5)
        self.assertFalse(summary["complete_file_inventory_in_output"])
        self.assertNotIn("sha256", json.dumps(summary))

    def test_delete_and_move_keep_both_paths_visible(self):
        self.git("mv", "app.txt", "renamed.txt")
        result = self.run_context()
        self.assertEqual({row["path"] for row in result["files"]}, {"app.txt", "renamed.txt"})

    def test_unicode_spaces_round_trip(self):
        name = "واجهة/ملف تجريبي.txt"
        self.write(name, "public fixture\n")
        result = self.run_context()
        self.assertEqual(result["files"][0]["path"], name)
        self.assertEqual(result["files"][0]["content_state"], "hashed")

    def test_path_escape_and_invalid_ref_fail_closed_without_git_diagnostics(self):
        self.assertIn("error", self.run_context("--path", "../outside", success=False))
        result = self.run_context("--base", "missing-ref-not-real", success=False)
        self.assertNotIn("fatal:", json.dumps(result))
        self.assertIn("error", result)

    def test_symlink_or_junction_outside_repo_is_not_hashed(self):
        outside = self.container / "outside"
        outside.mkdir()
        (outside / "data.txt").write_text("outside marker\n")
        link = self.repo / "linked"
        if os.name == "nt":
            result = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(outside)], capture_output=True)
            self.assertEqual(result.returncode, 0, "Cannot create isolated junction fixture")
        else:
            link.symlink_to(outside, target_is_directory=True)
        try:
            # Git's inventory may represent a link itself or files beneath a
            # Windows junction. Either must remain outside collector hashing.
            result = self.run_context()
            linked = [row for row in result["files"] if row["path"].startswith("linked")]
            self.assertTrue(linked)
            self.assertTrue(all(row["content_state"] in {"link_not_followed", "outside_repository_not_read"} for row in linked))
            self.assertTrue(all("sha256" not in row for row in linked))
            self.assertFalse(result["snapshot_complete_for_selected_non_secret_files"])
        finally:
            if os.name == "nt":
                os.rmdir(link)  # Removes this junction only, never its contents.
            else:
                link.unlink()
        self.assertTrue((outside / "data.txt").is_file())


if __name__ == "__main__":
    unittest.main(verbosity=2)
