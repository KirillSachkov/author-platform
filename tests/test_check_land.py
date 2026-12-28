"""A pull request merges only with a green Harness and the recorded steps of its last commit."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/checks"))
from land import needs, refusals  # noqa: E402

PULL = {"number": 7, "state": "OPEN", "isDraft": False, "baseRefName": "main", "headRefOid": "a" * 40, "mergeable": "MERGEABLE"}
GREEN = {"id": 2, "name": "Harness", "status": "completed", "conclusion": "success", "app": {"id": 15368}}
REVIEW = {"context": "review", "state": "success", "description": "два ревьюера"}
VERIFY = {"context": "verify", "state": "success", "description": "PASS"}
PAGE = ["apps/web/home.ts"]


class NeedsTest(unittest.TestCase):
    def test_steps_follow_the_change(self):
        for paths, steps in ((["docs/design/interface.md", "README.md"], []),
                             (["docs/design/interface.md", "docs/agents/testing.md"], ["review"]),
                             ([".agents/skills/pr/SKILL.md"], ["review"]), (["AGENTS.md"], ["review"]),
                             (["tools/deploy.py", "tests/deploy-stand.py"], ["review"]),
                             (["docs/design/feature-checks/70.json"], ["review"]), ([], ["review"]),
                             (["README.md", *PAGE], ["review", "verify"]),
                             (["apps/server/modules/access/migrations/200-new.sql"], ["review", "verify"]),
                             (["packages/contracts/README.md"], ["review"])):
            with self.subTest(paths):
                self.assertEqual(needs(paths), steps)


class RefusalsTest(unittest.TestCase):
    def refuse(self, pull=(), paths=PAGE, runs=(GREEN,), statuses=(REVIEW, VERIFY)):
        return refusals({**PULL, **dict(pull)}, paths, list(runs), list(statuses))

    def test_complete_change_passes(self):
        self.assertEqual(self.refuse(), [])
        self.assertEqual(self.refuse(paths=["docs/a.md"], statuses=()), [])

    def test_each_missing_step_is_named(self):
        self.assertEqual(len(self.refuse(statuses=())), 2)
        self.assertIn("ревью", self.refuse(statuses=[VERIFY])[0])
        self.assertIn("проверка", self.refuse(statuses=[REVIEW])[0])
        self.assertIn("кнопка", self.refuse(statuses=[REVIEW, {**VERIFY, "state": "failure", "description": "кнопка"}])[0])

    def test_harness_counts_only_from_actions_and_only_the_last_run(self):
        for runs in ((), ({**GREEN, "conclusion": "failure"},), ({**GREEN, "conclusion": None, "status": "in_progress"},),
                     ({**GREEN, "app": {"id": 1}},), (GREEN, {**GREEN, "id": 3, "conclusion": "cancelled"})):
            with self.subTest(runs):
                self.assertIn("Harness", self.refuse(runs=runs)[0])
        self.assertEqual(self.refuse(runs=({**GREEN, "id": 1, "conclusion": "failure"}, GREEN)), [])

    def test_held_or_unfit_pull_request(self):
        for change in ({"isDraft": True}, {"state": "MERGED"}, {"baseRefName": "feature"}, {"mergeable": "CONFLICTING"}):
            with self.subTest(change):
                self.assertEqual(len(self.refuse(change)), 1)


class CommandTest(unittest.TestCase):
    """The command against a fake gh that answers from a file and keeps the calls."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        gh = self.root / "bin/gh"
        gh.parent.mkdir()
        gh.write_text(f"#!{sys.executable}\n" + """
import json, pathlib, sys
root, line = pathlib.Path(__file__).parents[1], " ".join(sys.argv[1:])
with (root / "calls").open("a") as calls: calls.write(line + "\\n")
for part, reply in json.loads((root / "replies").read_text()):
    if part in line: print(reply if isinstance(reply, str) else json.dumps(reply)); break
else: sys.exit("unexpected: " + line)
""")
        gh.chmod(0o755)
        self.git("init", "-q")
        self.git("commit", "-qm", "one", "--allow-empty")
        self.head = self.git("rev-parse", "HEAD")

    def git(self, *args):
        (self.root / "work").mkdir(exist_ok=True)
        return subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", *args],
                              cwd=self.root / "work", check=True, capture_output=True, text=True).stdout.strip()

    def land(self, *args, statuses=(REVIEW, VERIFY), head=None):
        replies = [("state,mergeCommit", {"state": "MERGED", "mergeCommit": {"oid": "b" * 40}}),
                   ("pr view", {**PULL, "headRefOid": head or self.head}), ("pr merge", ""), ("/files", "\n".join(PAGE)),
                   ("/check-runs", {"check_runs": [GREEN]}), ("/status?", {"statuses": list(statuses)}), ("statuses/", {})]
        (self.root / "replies").write_text(json.dumps(replies))
        run = subprocess.run([sys.executable, ROOT / "tools/checks/land.py", *args], cwd=self.root / "work", capture_output=True,
                             text=True, env={**os.environ, "PATH": f"{self.root / 'bin'}:{os.environ['PATH']}"})
        return run, (self.root / "calls").read_text() if (self.root / "calls").exists() else ""

    def test_merge_names_the_checked_commit(self):
        run, calls = self.land("merge", "7")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn("pr merge 7 --merge --match-head-commit " + self.head, calls)

    def test_merge_without_verification_never_reaches_github(self):
        run, calls = self.land("merge", "7", statuses=[REVIEW])
        self.assertEqual(run.returncode, 1)
        self.assertNotIn("pr merge", calls)

    def test_record_belongs_to_the_pushed_commit(self):
        run, calls = self.land("record", "verify", "PASS, 4 пункта")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn(f"statuses/{self.head} -f context=verify -f state=success", calls)
        run, calls = self.land("record", "verify", "PASS", head="c" * 40)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(calls.count("statuses/"), 1)


if __name__ == "__main__":
    unittest.main()
