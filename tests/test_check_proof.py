"""main skips the full set only after a pull request proved the same tree, a night only after a full run.

GitHub is replaced by a `gh` command that answers from a file. The fields and the filters are those of
the real answers for merged pull requests of this repository.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_check_scope import CHANGE, CONTROL, FULL, HEAVY, IMAGE, PRODUCT, SCOPE  # noqa: E402

FAKE_GH = """#!{python}
import json, os, sys
from urllib.parse import parse_qs, urlsplit
world = json.load(open(os.environ["WORLD"]))
assert sys.argv[1] == "api" and len(sys.argv) == 3, sys.argv
path = urlsplit(sys.argv[2])
query = {key: value[0] for key, value in parse_qs(path.query).items()}
assert path.path.startswith("repos/KirillSachkov/author-platform/"), path.path
what = path.path.split("/")[3:]
if world.get("broken") and world["broken"] in path.path:
    print(world["answer"])
    sys.exit(world["code"])
if what[0] == "commits" and what[2:] == ["pulls"]:
    print(json.dumps(world["pulls"].get(what[1], [])))
elif what[:2] == ["git", "commits"]:
    print(json.dumps(dict(sha=what[2], tree=dict(sha=world["trees"][what[2]]))))
elif what == ["actions", "workflows", "harness.yml", "runs"]:
    runs = [run for run in world["runs"] if run["head_sha"] == query["head_sha"]
            and run["event"] == query.get("event", run["event"]) and run["head_branch"] == query.get("branch", run["head_branch"])]
    print(json.dumps(dict(total_count=len(runs), workflow_runs=sorted(runs, key=lambda run: -run["id"]))))
elif what[:2] == ["actions", "runs"] and what[3:] == ["jobs"]:
    jobs = world["jobs"][what[2]]
    print(json.dumps(dict(total_count=len(jobs) + world.get("hidden", 0), jobs=jobs)))
else:
    sys.exit("unexpected gh " + path.path)
"""
MATRIX = {"commerce": ["purchase", "club"], "deploy": ["release private failure late", "interruption reopened"]}


class ProofTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "repository"
        self.root.mkdir()
        self.bin = Path(folder.name) / "bin"
        self.bin.mkdir()
        (self.bin / "gh").write_text(FAKE_GH.replace("{python}", sys.executable))
        (self.bin / "gh").chmod(0o755)
        self.world, self.state = Path(folder.name) / "world.json", dict(pulls={}, trees={}, runs=[], jobs={})
        self.git("init", "-qb", "main")
        self.start = self.commit("apps/web/start.ts")
        self.run_of(self.start, "push", FULL)

    def git(self, *args):
        return subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", *args],
                              cwd=self.root, check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, *paths):
        for path in paths:
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            (self.root / path).write_text(path)
        self.git("add", ".")
        self.git("commit", "-qm", "change", "--allow-empty")
        return self.git("rev-parse", "HEAD")

    def run_of(self, sha, event, succeeded, conclusion="success", status="completed", **jobs):
        run = len(self.state["runs"]) + 1
        self.state["runs"].append(dict(id=run, event=event, head_sha=sha, status=status, conclusion=conclusion,
                                       head_branch="task" if event == "pull_request" else "main"))
        listed = []
        for job in sorted(FULL):
            outcome = jobs.get(job.replace("-", "_"), "success" if job in succeeded else "skipped")
            parts = MATRIX.get(job, []) if outcome != "skipped" else []
            listed += [dict(name=f"{job} ({part})", conclusion=outcome) for part in parts] or [dict(name=job, conclusion=outcome)]
        self.state["jobs"][str(run)] = [dict(name="scope", conclusion="success"), *listed, dict(name="Harness", conclusion=conclusion)]

    def merge(self, *paths, proved=PRODUCT, base="main", late=(), run=None):
        """Merge a pull request with these files. `late` lands on main first, so the trees differ."""
        self.git("checkout", "-qb", "task")
        head = self.commit(*paths)
        self.git("checkout", "-q", "main")
        if late:
            self.run_of(self.commit(*late), "push", FULL)
        self.git("merge", "-q", "--no-ff", "-m", "merge", "task")
        self.git("branch", "-qD", "task")
        merged = self.git("rev-parse", "HEAD")
        self.state["trees"][head] = self.git("rev-parse", head + "^{tree}")
        self.state["pulls"][merged] = [dict(number=7, merged_at="2026-01-01T00:00:00Z", merge_commit_sha=merged,
                                            base=dict(ref=base), head=dict(sha=head))]
        if proved is not None:
            self.run_of(head, "pull_request", proved, **(run or {}))
        return merged

    def choose(self, event, sha):
        self.world.write_text(json.dumps(self.state))
        run = subprocess.run([sys.executable, SCOPE, "choose", "--event", event, "--sha", sha], cwd=self.root, capture_output=True, text=True,
                             env=dict(os.environ, WORLD=str(self.world), PATH=str(self.bin) + os.pathsep + os.environ["PATH"]))
        self.assertEqual(run.returncode, 0, run.stderr)
        outputs = dict(line.split("=", 1) for line in run.stdout.splitlines())
        self.assertEqual(set(json.loads(outputs["jobs"])), {"full": FULL, "image": IMAGE, "idle": set()}[outputs["route"]])
        return outputs["route"], run.stderr

    def full(self, sha, reason):
        route, text = self.choose("push", sha)
        self.assertEqual(route, "full", text)
        self.assertIn(reason, text)

    # A merge

    def test_the_tree_a_pull_request_proved_only_builds_its_image(self):
        for paths, proved in ((["apps/web/page.ts"], PRODUCT), (["docs/a.md"], set()), (["tools/backup.py"], HEAVY | CONTROL), (["Dockerfile"], CHANGE)):
            with self.subTest(paths):
                merged = self.merge(*paths, proved=proved)
                self.assertEqual(self.choose("push", merged)[0], "image")
                self.run_of(merged, "push", IMAGE)

    def test_a_tree_that_was_never_checked_runs_everything(self):
        self.full(self.merge("apps/web/page.ts", late=["apps/web/other.ts"]), "дерево")

    def test_only_a_merged_pull_request_into_main_counts(self):
        direct = self.commit("apps/web/direct.ts")
        self.full(direct, "PR")
        self.run_of(direct, "push", FULL)
        self.full(self.merge("apps/web/page.ts", base="feature"), "PR")
        merged = self.git("rev-parse", "HEAD")
        pull, = self.state["pulls"][merged]
        for change in (dict(merged_at=None), dict(merge_commit_sha="0" * 40)):
            with self.subTest(change):
                self.state["pulls"][merged] = [dict(pull, base=dict(ref="main"), **change)]
                self.full(merged, "PR")

    def test_the_last_run_of_the_pull_request_has_to_be_green(self):
        merged = self.merge("apps/web/page.ts", proved=None)
        head = self.state["pulls"][merged][0]["head"]["sha"]
        self.full(merged, "прогон")
        self.run_of(head, "push", FULL)
        self.full(merged, "прогон")
        for last in (dict(conclusion="failure"), dict(conclusion="cancelled"), dict(conclusion=None, status="in_progress")):
            with self.subTest(last):
                self.run_of(head, "pull_request", FULL)
                self.run_of(head, "pull_request", FULL, **last)
                self.full(merged, "прогон")

    def test_a_run_scoped_to_another_base_does_not_cover_the_change(self):
        # The migration was in the base of a stacked pull request, so its run skipped the heavy jobs.
        self.full(self.merge("apps/server/modules/access/migrations/200-new.sql", proved=PRODUCT), "backup-restore")

    def test_one_red_part_of_a_job_is_not_a_proof(self):
        merged = self.merge("apps/web/page.ts")
        next(job for job in self.state["jobs"][str(len(self.state["runs"]))] if job["name"] == "commerce (club)")["conclusion"] = "failure"
        self.full(merged, "не доказ")

    def test_an_unproved_commit_below_is_checked_with_the_next_one(self):
        self.commit("apps/web/direct.ts")
        self.full(self.merge("docs/a.md", proved=set()), "commerce")

    def test_a_merge_does_not_wait_for_the_run_of_the_previous_one(self):
        self.merge("apps/web/page.ts")
        self.run_of(self.git("rev-parse", "HEAD"), "push", IMAGE, conclusion=None, status="in_progress")
        self.assertEqual(self.choose("push", self.merge("docs/a.md", proved=set()))[0], "image")

    def test_a_green_run_far_below_is_not_looked_for(self):
        self.state["runs"].clear()
        self.full(self.merge("apps/web/page.ts"), "предыдущ")

    def test_any_doubt_about_github_runs_everything(self):
        merged = self.merge("apps/web/page.ts")
        for broken in ("/pulls", "/git/commits/", "/runs", "/jobs"):
            for code, answer in ((1, '{"message": "Bad gateway"}'), (0, "<html>"), (0, '{"message": "Not Found"}'), (0, "[{}]"), (0, "null")):
                with self.subTest(broken, answer=answer):
                    self.state.update(broken=broken, code=code, answer=answer)
                    self.full(merged, "")
        self.state.update(broken="", hidden=1)
        self.full(merged, "")

    # A night

    def test_a_night_runs_only_what_no_full_run_has_passed(self):
        self.assertEqual(self.choose("schedule", self.start)[0], "idle")
        merged = self.merge("apps/web/page.ts")
        self.run_of(merged, "push", IMAGE)
        self.assertEqual(self.choose("schedule", merged)[0], "full")
        self.run_of(merged, "schedule", FULL, conclusion="cancelled", deploy="cancelled")
        self.run_of(merged, "schedule", FULL, conclusion="cancelled")
        self.run_of(merged, "schedule", FULL, conclusion="failure", commerce="failure")
        self.run_of(merged, "schedule", set())
        self.assertEqual(self.choose("schedule", merged)[0], "full")
        self.run_of(merged, "schedule", FULL)
        self.run_of(merged, "schedule", set())
        self.assertEqual(self.choose("schedule", merged)[0], "idle")

    def test_a_night_without_an_answer_runs_everything(self):
        self.state.update(broken="/runs", code=1, answer="")
        self.assertEqual(self.choose("schedule", self.start)[0], "full")


if __name__ == "__main__":
    unittest.main()
