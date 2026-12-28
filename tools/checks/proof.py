"""Ask GitHub what has already been proved. Every doubt is an answer "no": the caller then checks everything.

The proof belongs to a tree: Harness names the head of the pull request in every checkout, so its run
proves the tree of that head, not of the merge that GitHub prepares.
"""
from functools import cache
import json
import os
import subprocess

REPOSITORY = os.environ.get("GITHUB_REPOSITORY") or "KirillSachkov/author-platform"
# How many commits below may still lack a run of their own before the change is checked in full.
DEPTH = 10


class Unproved(Exception):
    """Says why the full set is needed."""


def api(path):
    reply = subprocess.run(["gh", "api", f"repos/{REPOSITORY}/{path}"], capture_output=True, text=True, timeout=60)
    if reply.returncode:
        raise Unproved("GitHub не ответил: " + path)
    return json.loads(reply.stdout)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.split()


def runs(sha, event):
    answer = api(f"actions/workflows/harness.yml/runs?head_sha={sha}&event={event}&per_page=100")["workflow_runs"]
    return [run for run in answer if run["head_sha"] == sha and run["event"] == event]


def succeeded(run):
    return run["status"] == "completed" and run["conclusion"] == "success"


def passed_jobs(run):
    """The jobs whose every matrix part succeeded in the last attempt of this run."""
    answer = api(f"actions/runs/{run['id']}/jobs?per_page=100")
    if answer["total_count"] != len(answer["jobs"]):
        raise Unproved("GitHub показал не все задания прогона")
    outcomes = {}
    for job in answer["jobs"]:
        # GitHub names a part of a matrix "job (part)".
        outcomes.setdefault(job["name"].split(" (")[0], set()).add(job["conclusion"])
    return {name for name, seen in outcomes.items() if seen == {"success"}}


@cache
def green_on_main(sha):
    last = max(runs(sha, "push"), key=lambda run: run["id"], default=None)
    return bool(last) and last["head_branch"] == "main" and succeeded(last)


def pull_request_run(sha):
    """The successful run of the pull request that became this commit with the same tree."""
    heads = [pull["head"]["sha"] for pull in api(f"commits/{sha}/pulls")
             if pull["merged_at"] and pull["merge_commit_sha"] == sha and pull["base"]["ref"] == "main"]
    if len(heads) != 1:
        raise Unproved("у коммита нет влитого в main PR")
    tree, = git("rev-parse", sha + "^{tree}")
    if api(f"git/commits/{heads[0]}")["tree"]["sha"] != tree:
        raise Unproved("дерево main отличается от дерева PR")
    last = max(runs(heads[0], "pull_request"), key=lambda run: run["id"], default=None)
    if not last or not succeeded(last):
        raise Unproved("последний прогон PR не зелёный")
    return last


def prove_merge(sha, jobs_between):
    """Return the proving run or raise Unproved. `jobs_between(base, sha)` names what the change needs."""
    return _prove(tuple(git("rev-list", "--first-parent", f"--max-count={DEPTH + 1}", sha)), jobs_between)


@cache
def _prove(commits, jobs_between):
    sha, below = commits[0], commits[1:]
    run = pull_request_run(sha)
    # The change is counted from the last proved commit, so what a red or stopped run left behind is not lost.
    # A merge just before this one may still be building its image: its own pull request proves it.
    for place, base in enumerate(below):
        if green_on_main(base) or _proved(below[place:], jobs_between):
            break
    else:
        raise Unproved("не нашёлся проверенный предыдущий коммит main")
    missing = sorted(set(jobs_between(base, sha)) - passed_jobs(run))
    if missing:
        raise Unproved("в прогоне PR не доказаны: " + ", ".join(missing))
    return run


@cache
def _proved(commits, jobs_between):
    try:
        return bool(_prove(commits, jobs_between))
    except Unproved:
        return False


def fully_checked(sha, jobs):
    """Whether one successful run on main has passed every job for this commit."""
    return any(succeeded(run) and run["head_branch"] == "main" and set(jobs) <= passed_jobs(run)
               for event in ("schedule", "push", "workflow_dispatch") for run in runs(sha, event))
