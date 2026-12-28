"""Choose the Harness jobs of a run. JOBS is the one place that says which job a change needs.

  scope.py choose --event E [--base SHA] [--sha SHA]   route, jobs and evidence for the workflow
  scope.py result                                      check $RESULTS, the `needs` of the last job

Routes:
  change   a pull request: the jobs its changed paths need
  image    main after a merge whose tree the pull request has already proved: build, receive, publish
  full     everything: main in any doubt, a night with new commits, a manual run
  idle     a night when this revision has already passed everything
"""
import argparse
import json
import os
import re
import subprocess
import sys

import proof

# A new job goes here, into the workflow with the same `if`, and into the `needs` of the last job.
# product: any change that a build or a test can read.
# heavy: the change reaches storage, delivery or the stand itself.
# control: the change reaches the control of the stand or the copy of real data in it.
# deploy: the change reaches the installer, whose rehearsal is the longest job.
# night: no change waits for it, only a full run has it.
JOBS = {
    "code": "product",
    "stand": "product",
    "commerce": "product",
    "learning-video": "product",
    "editorial": "product",
    "course-release": "product",
    "club-tariffs": "product",
    "club-agreements": "product",
    "stand-rules": "heavy",
    "stand-control": "control",
    "rehearsal": "heavy",
    "backup-restore": "heavy",
    "release": "heavy",
    "receive-release": "heavy",
    "author-acceptance": "heavy",
    "deploy": "deploy",
    "interface": "night",
}
FIXED = {"full": list(JOBS), "image": ["release", "receive-release"], "idle": []}

# Documents and agent instructions. No build and no product test reads them: the scope job checks
# their links, the pipeline rules and land.py itself.
QUIET = re.compile(r"docs/.+\.md|[^/]+\.md|\.agents/.+|\.claude/.+|docs/agents/.+")
# These choose and prove the jobs of their own pull request, so their change is checked by everything.
CHOICE = r"tools/checks/(?:scope|proof|night_issue|github_api)\.py"
HEAVY = re.compile(
    CHOICE + r"|stand|compose[^/]*\.yaml|Dockerfile|\.dockerignore|\.node-version|package(?:-lock)?\.json|\.github/.+"
    r"|tools/(?!checks/).+|apps/telegram/.+|packages/(?:contracts|runtime)/telegram[^/]*"
    r"|(?:apps|packages)/(?:.+/)?transfer(?:/.+|[^/]*)|apps/server/(?:worker|roster|operator)\.ts|apps/server/modules/[^/]+/migrations/.+"
    r"|apps/server/modules/materials/adapters/objects\.ts|apps/web/release-ingress\.ts"
    r"|tests/(?:author-acceptance|author_evidence|backup|deploy|import-release|library_rehearsal|previous[-_]|publish-|release|recovery_|reliability|scenario-|stand-"
    r"|test-callback|roster|transfer).*"
    # Shared with the ordinary checks: accounts, purchase, communities, video and the browser of the heavy ones.
    r"|tests/(?:[^/]*[_-]fixture\.(?:py|mjs)|(?:commerce|community)-profile\.py|video-playback-stand\.py"
    r"|(?:bank_server|community_purchase|controlled_evidence|approved_message|stand_browser|club_tariff_browser)\.py)")
# A migration belongs here too: the load of the copy applies the migrations of the branch to real rows.
CONTROL = re.compile(
    CHOICE + r"|stand|compose[^/]*\.yaml|Dockerfile|\.dockerignore|\.github/.+"
    r"|tools/(?:stand_|backup|docker_retry|migrate|release).*|apps/server/modules/(?:stand/.+|[^/]+/migrations/.+)"
    r"|tests/stand-.*")
DEPLOY = re.compile(
    CHOICE + r"|stand|compose[^/]*\.yaml|Dockerfile|\.dockerignore|\.github/.+|tools/(?:deploy|release|publish_image|migrate|docker_retry)[^/]*"
    r"|tools/checks/live\.py|apps/web/release-ingress\.ts"
    r"|tests/(?:deploy|publish-|release).*")


def jobs_for(paths):
    """The jobs that protect these changed paths. No paths means nothing is known: everything a change can need."""
    kinds = {kind for kind, applies in (("product", lambda path: not QUIET.fullmatch(path)),
                                        ("heavy", HEAVY.fullmatch), ("control", CONTROL.fullmatch), ("deploy", DEPLOY.fullmatch))
             if not paths or any(applies(path) for path in paths)}
    return [job for job, kind in JOBS.items() if kind in kinds]


def changed(base, head="HEAD"):
    # Without rename detection a moved file also reports its old path.
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", f"{base}...{head}"],
                         check=True, capture_output=True, text=True).stdout
    return [path for path in out.split("\0") if path]


def jobs_between(base, head):
    return jobs_for(changed(base, head))


def choose(event, base, sha):
    """Return (route, jobs, reason)."""
    if event == "pull_request" and base:
        return "change", jobs_for(changed(base)), "проверки по изменённым файлам"
    try:
        if event == "push":
            run = proof.prove_merge(sha, jobs_between)
            return "image", FIXED["image"], f"дерево проверено в PR, прогон {run['id']}"
        if event == "schedule" and proof.fully_checked(sha, JOBS):
            return "idle", FIXED["idle"], "после последнего полного прогона коммитов нет"
        reason = {"schedule": "есть коммиты после последнего полного прогона", "workflow_dispatch": "ручной запуск"}.get(
            event, "основа сравнения неизвестна")
    except proof.Unproved as doubt:
        reason = str(doubt)
    except Exception as error:  # An unexpected answer is a doubt too, never a reason to skip.
        reason = f"ответ GitHub не разобран: {error!r}"
    return "full", FIXED["full"], reason


def problems(needs):
    """What keeps the last job from passing. A job is skipped only when the chosen route leaves it out."""
    scope = needs.get("scope") or {}
    if scope.get("result") != "success":
        return [f"scope: {scope.get('result')}, выбор проверок не состоялся"]
    outputs = scope.get("outputs") or {}
    route = outputs.get("route")
    try:
        chosen = json.loads(outputs.get("jobs") or "")
    except ValueError:
        chosen = None
    if (route not in ("change", *FIXED) or not isinstance(chosen, list) or not all(job in JOBS for job in chosen)
            or set(chosen) != set(FIXED.get(route, chosen))):
        return [f"scope: непонятный маршрут {route!r} с заданиями {outputs.get('jobs')!r}"]
    found = [f"{job}: нет в таблице JOBS" for job in needs if job != "scope" and job not in JOBS]
    for job in JOBS:
        actual, expected = (needs.get(job) or {}).get("result"), "success" if job in chosen else "skipped"
        if actual != expected:
            found.append(f"{job}: {actual}, маршрут {route} ждёт {expected}")
    return found


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    choice = commands.add_parser("choose")
    choice.add_argument("--event", required=True)
    choice.add_argument("--base", default="")
    choice.add_argument("--sha", default="HEAD")
    commands.add_parser("result")
    args = parser.parse_args()
    if args.command == "result":
        needs = json.loads(os.environ["RESULTS"])
        for name, job in needs.items():
            print(f"{name}: {job.get('result')}")
        found = problems(needs)
        sys.exit("\n".join(["Harness не принят:", *found]) if found else 0)
    route, jobs, reason = choose(args.event, args.base, args.sha)
    print(f"route={route}")
    print("jobs=" + json.dumps(jobs))
    # The evidence of the ordinary jobs is kept when author-acceptance compares it.
    print("evidence=" + str("author-acceptance" in jobs).lower())
    line = f"Маршрут {route}: {reason}"
    print(line, file=sys.stderr)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as file:
            file.write(line + "\n")
