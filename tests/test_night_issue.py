"""A red night leaves one open Issue: the first failure opens it, the next one adds a comment."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "tools/checks/night_issue.py"
sys.path.insert(0, str(SCRIPT.parent))
import github_api  # noqa: E402

RUN = "https://github.com/KirillSachkov/author-platform/actions/runs/900"
FAKE_GH = """#!{python}
import json, os, sys
from urllib.parse import parse_qs, urlsplit
place = os.environ["WORLD"]
world, args = json.load(open(place)), sys.argv[1:]
assert args[0] == "api", args
path = urlsplit(args[-1] if args[1] == "--method" else args[1])
what = path.path.removeprefix("repos/KirillSachkov/author-platform/")
query = parse_qs(path.query)
if "--method" in args:
    assert args[1:3] == ["--method", "POST"] and args[3:5] == ["--input", "-"], args
    world["sent"].append([what, json.load(sys.stdin)])
    json.dump(world, open(place, "w"))
    print("{}")
elif what == "actions/runs/900":
    print(json.dumps(world["run"]))
elif what == "actions/runs/900/jobs":
    print(json.dumps(dict(total_count=len(world["jobs"]), jobs=world["jobs"])))
elif what == "labels":
    print(json.dumps([dict(name=name) for name in world["labels"]]))
elif what == "issues":
    # GitHub filters first and cuts to a page after that.
    assert query["state"] == ["open"], query
    author = query.get("creator", [None])[0]
    print(json.dumps([issue for issue in world["issues"] if author in (None, issue["user"]["login"])][:int(query["per_page"][0])]))
else:
    sys.exit("unexpected gh " + what)
"""


class NightIssueTest(unittest.TestCase):
    def report(self, conclusion="failure", jobs=(), issues=(), labels=("idea", "bug", "todo")):
        with tempfile.TemporaryDirectory() as folder:
            gh, world = Path(folder) / "gh", Path(folder) / "world.json"
            gh.write_text(FAKE_GH.replace("{python}", sys.executable))
            gh.chmod(0o755)
            world.write_text(json.dumps(dict(
                run=dict(id=900, conclusion=conclusion, event="schedule", html_url=RUN, head_sha="a" * 40), labels=labels, issues=issues, sent=[],
                jobs=[dict(name=name, conclusion=outcome, html_url=f"{RUN}/job/{number}") for number, (name, outcome) in enumerate(jobs)])))
            run = subprocess.run([sys.executable, SCRIPT, "900"], capture_output=True, text=True,
                                 env=dict(os.environ, WORLD=str(world), PATH=folder + os.pathsep + os.environ["PATH"],
                                          GITHUB_REPOSITORY="KirillSachkov/author-platform"))
            self.assertEqual(run.returncode, 0, run.stderr)
            return json.loads(world.read_text())["sent"]

    def test_the_first_failure_opens_an_issue(self):
        (what, issue), = self.report(jobs=[("scope", "success"), ("commerce (club)", "failure"), ("stand (bot)", "timed_out"),
                                           ("deploy (late)", "cancelled"), ("publish", "skipped"), ("Harness", "failure")])
        self.assertEqual((what, issue["labels"]), ("issues", ["idea", "bug"]))
        for part in (RUN, "commerce (club)", "stand (bot)", "deploy (late)", "a" * 40, "## Что должно работать"):
            self.assertIn(part, issue["body"])
        for part in ("scope", "publish", "@"):
            self.assertNotIn(part, issue["body"])

    def test_the_next_failure_adds_to_the_open_issue(self):
        first, = self.report(jobs=[("commerce (club)", "failure")])
        ours = dict(number=41, title=first[1]["title"], body=first[1]["body"], user=dict(login="github-actions[bot]"))
        (what, comment), = self.report(jobs=[("scope", "failure"), ("Harness", "failure")], issues=[dict(ours, number=40, body="other"), ours])
        self.assertEqual(what, "issues/41/comments")
        self.assertIn("scope", comment["body"])
        self.assertIn(RUN, comment["body"])
        # Newer Issues of other people do not push it out of the page.
        crowd = [dict(ours, number=number, user=dict(login="someone")) for number in range(200, 300)]
        (what, _), = self.report(jobs=[("commerce (club)", "failure")], issues=[*crowd, ours])
        self.assertEqual(what, "issues/41/comments")
        # The repository is public: a stranger's issue or a pull request with the same text is not ours.
        for foreign in (dict(ours, user=dict(login="someone")), dict(ours, pull_request={})):
            (what, _), = self.report(jobs=[("commerce (club)", "failure")], issues=[foreign])
            self.assertEqual(what, "issues")

    def test_a_run_stopped_as_a_whole_is_reported(self):
        for conclusion in ("cancelled", "timed_out", "startup_failure"):
            with self.subTest(conclusion):
                (_, issue), = self.report(conclusion, jobs=[])
                self.assertIn(conclusion, issue["body"])

    def test_an_absent_label_is_not_invented(self):
        (_, issue), = self.report(jobs=[("code", "failure")], labels=["idea"])
        self.assertEqual(issue["labels"], ["idea"])

    def test_github_that_never_answers_does_not_hold_the_job(self):
        with mock.patch("github_api.subprocess.run") as run:
            run.return_value.stdout = "{}"
            github_api.api("labels")
        self.assertEqual(run.call_args.kwargs["timeout"], 60)

    def test_a_green_night_stays_silent(self):
        self.assertEqual(self.report("success", jobs=[("scope", "success")]), [])


if __name__ == "__main__":
    unittest.main()
