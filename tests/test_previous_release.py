"""tests/previous_release.py: which release a rollback returns after this change, and which of its tests prove it."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import previous_release  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


class History(unittest.TestCase):
    """A repository whose main only grows by merges, as this one."""
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.git("init", "-q", "-b", "main")
        self.first = self.commit("first")

    def git(self, *args, cwd=None):
        return subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                               "-c", "commit.gpgsign=false", *args],
                              cwd=cwd or self.root, check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, name, path=None):
        file = self.root / (path or name + ".txt")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(name)
        self.git("add", ".")
        self.git("commit", "-qm", name)
        return self.git("rev-parse", "HEAD")

    def branch(self, name, start="main"):
        self.git("switch", "-qc", name, start)

    def merge(self, name, into="main"):
        self.git("switch", "-q", into)
        self.git("merge", "-q", "--no-ff", "-m", "merge " + name, name)
        return self.git("rev-parse", "HEAD")

    def previous(self, head, main="main"):
        self.git("update-ref", "refs/remotes/origin/main", main)
        self.git("switch", "-q", "--detach", head)
        return previous_release.previous_commit(self.root)


class PreviousCommit(History):
    def test_pull_request_starts_from_the_main_it_was_made_of(self):
        self.branch("task")
        head = self.commit("change")
        self.git("switch", "-q", "main")
        self.commit("later")
        self.assertEqual(self.previous(head), self.first)

    def test_pull_request_that_took_main_in_starts_from_that_main(self):
        self.branch("task")
        self.commit("change")
        self.git("switch", "-q", "main")
        later = self.commit("later")
        head = self.merge("main", into="task")
        self.assertEqual(self.previous(head), later)

    def test_pull_request_into_another_branch_still_starts_from_main(self):
        self.branch("integration")
        self.commit("sibling")
        self.branch("task", "integration")
        head = self.commit("change")
        self.assertEqual(self.previous(head), self.first)

    def test_merge_and_night_start_from_the_main_before_the_merge(self):
        self.branch("task")
        self.commit("change")
        merged = self.merge("task")
        self.assertEqual(self.previous(merged), self.first)

    def test_repeated_run_of_an_earlier_merge_does_not_see_later_ones(self):
        self.branch("one")
        self.commit("one")
        one = self.merge("one")
        self.branch("two")
        self.commit("two")
        two = self.merge("two")
        self.branch("three")
        self.commit("three")
        three = self.merge("three")
        self.assertEqual(self.previous(two, main=three), one)

    def test_repeated_run_of_a_merged_pull_request_is_not_compared_with_itself(self):
        self.branch("task")
        head = self.commit("change")
        self.merge("task")
        self.assertEqual(self.previous(head), self.first)

    def test_unknown_history_is_a_failure(self):
        with self.assertRaisesRegex(SystemExit, "Нет предыдущего выпуска"):
            self.previous(self.first, main=self.first)
        self.commit("second")
        copy = self.root / "copy"
        self.git("clone", "-q", "--depth", "1", "file://" + str(self.root), str(copy))
        with self.assertRaisesRegex(SystemExit, "неполная история"):
            previous_release.previous_commit(copy)
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        with self.assertRaisesRegex(SystemExit, "origin/main"):
            previous_release.previous_commit(self.root)


class PreviousTests(History):
    CHECKS = {"вход": ("tests/new-name.py", "tests/entry.py"), "покупка": ("tests/purchase.py",)}

    def test_a_check_is_found_under_its_new_or_its_old_name(self):
        self.commit("entry", "tests/entry.py")
        previous = self.commit("purchase", "tests/purchase.py")
        self.assertEqual(previous_release.scripts(self.root, previous, self.CHECKS),
                         {"вход": "tests/entry.py", "покупка": "tests/purchase.py"})
        renamed = self.commit("renamed", "tests/new-name.py")
        self.assertEqual(previous_release.scripts(self.root, renamed, self.CHECKS)["вход"], "tests/new-name.py")

    def test_a_missing_check_is_a_failure_that_names_it(self):
        previous = self.commit("purchase", "tests/purchase.py")
        with self.assertRaisesRegex(SystemExit, "вход.*tests/new-name.py, tests/entry.py"):
            previous_release.scripts(self.root, previous, self.CHECKS)

    def test_every_check_exists_in_this_revision(self):
        """This revision is the previous one of the next change: rename a script here and in CHECKS together."""
        for what, names in previous_release.CHECKS.items():
            with self.subTest(what):
                self.assertTrue(any((ROOT / name).is_file() for name in names), names)

    def test_new_migrations_are_named(self):
        self.commit("old", "apps/server/modules/access/migrations/001-old.sql")
        previous = self.commit("other", "apps/web/page.ts")
        self.assertEqual(previous_release.new_migrations(self.root, previous), [])
        self.commit("query", "apps/server/modules/access/adapters/query.sql")
        self.commit("new", "apps/server/modules/access/migrations/002-new.sql")
        self.assertEqual(previous_release.new_migrations(self.root, previous), ["access/migrations/002-new.sql"])


if __name__ == "__main__":
    unittest.main()
