#!/usr/bin/env python3
"""Merge a pull request only when its last commit passed every step of the pipeline.

The review and the verification happen in an agent's session, where GitHub cannot see them. `record`
leaves each as a commit status, so it belongs to one exact revision and a new commit starts without it.
See docs/agents/project-settings.md.
"""
import argparse
import json
import re
import subprocess
import sys

from scope import DOCUMENT

# Instructions steer every later change, so they are reviewed like code.
INSTRUCTIONS = re.compile(r"(?:.+/)?(?:AGENTS|CLAUDE)[^/]*\.md|CODING_STANDARDS\.md|docs/agents/.+|\.agents/.+")
# What reaches the running application: its code, its dependencies and its image.
PRODUCT = re.compile(r"(?:apps|packages)/.+(?<!\.md)|package(?:-lock)?\.json|Dockerfile|author-mcp|tsconfig\.json|tools/migrate\.sh")
STEPS = {"review": "ревью", "verify": "проверка в приложении"}
ACTIONS_APP = 15368


def needs(paths):
    """The steps this change has to pass besides Harness."""
    prose = bool(paths) and all(DOCUMENT.fullmatch(path) and not INSTRUCTIONS.fullmatch(path) for path in paths)
    product = any(PRODUCT.fullmatch(path) for path in paths)
    return [] if prose else ["review", "verify"] if product else ["review"]


def refusals(pull, paths, runs, statuses, retargeted=""):
    """Why the change may not merge. What ran before `retargeted` judged the difference from another base."""
    found = []
    runs = [run for run in runs if run["created_at"] >= retargeted]
    statuses = [status for status in statuses if status["created_at"] >= retargeted]
    if pull["state"] != "OPEN":
        found.append("PR уже закрыт или влит")
    if pull["isDraft"]:
        found.append("PR – черновик: он ждёт слова владельца или ещё не готов")
    if pull["baseRefName"] != "main":
        found.append("PR направлен не в main")
    if pull["mergeable"] == "CONFLICTING":
        found.append("Есть конфликт с main")
    harness = max((run for run in runs if run["name"] == "Harness" and run["app"]["id"] == ACTIONS_APP),
                  key=lambda run: run["id"], default=None)
    if not harness or harness["conclusion"] != "success":
        found.append("Harness не зелёный: " + (harness and (harness["conclusion"] or harness["status"]) or "ещё идёт или не запускался"
                     + (" после смены базы: если прогона нет, закрой и открой PR" if retargeted else "")))
    # GitHub returns the newest status of each context.
    recorded = {status["context"]: status for status in statuses}
    for step in needs(paths):
        status = recorded.get(step)
        if not status:
            found.append(f"Нет записи «{STEPS[step]}» для этого коммита")
        elif status["state"] != "success":
            found.append(f"Не пройдена {STEPS[step]}: " + (status["description"] or status["state"]))
    return found


def output(*command):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit("Команда " + " ".join(command[:3]) + " завершилась с ошибкой: " + result.stderr.strip()[-600:])
    return result.stdout.strip()


def api(path, *options):
    return output("gh", "api", "repos/{owner}/{repo}/" + path, *options)


def read_pull(number):
    fields = "number,state,isDraft,baseRefName,headRefOid,mergeable"
    return json.loads(output("gh", "pr", "view", *([number] if number else []), "--json", fields))


def inspect(number):
    pull = read_pull(number)
    commit = "commits/" + pull["headRefOid"]
    paths = api(f"pulls/{pull['number']}/files", "--paginate", "--jq", ".[] | .filename, (.previous_filename // empty)").splitlines()
    runs = json.loads(api(commit + "/check-runs?check_name=Harness"))["check_runs"]
    # A run judges the base it was created with, and a repeated run keeps it. Its last job starts much later.
    created = {run["check_suite_id"]: run["created_at"] for run in
               json.loads(api(f"actions/runs?head_sha={pull['headRefOid']}&per_page=100"))["workflow_runs"]}
    runs = [{**run, "created_at": created.get(run["check_suite"]["id"], "")} for run in runs]
    statuses = json.loads(api(commit + "/status?per_page=100"))["statuses"]
    changes = api(f"issues/{pull['number']}/events", "--paginate", "--jq",
                  '.[] | select(.event | IN("base_ref_changed", "automatic_base_change_succeeded")) | .created_at')
    found = refusals(pull, paths, runs, statuses, max(changes.splitlines(), default=""))
    print(f"PR #{pull['number']}, коммит {pull['headRefOid'][:8]}. Кроме Harness нужны: "
          + (", ".join(STEPS[step] for step in needs(paths)) or "ничего"))
    for status in statuses:
        if status["context"] in STEPS:
            print(f"  {STEPS[status['context']]}: {status['state']} – {status['description']}")
    for reason in found:
        print("Отказ: " + reason, file=sys.stderr)
    return pull, found


def record(step, judged, text, state):
    head = read_pull(None)["headRefOid"]
    if len(judged) < 8 or not head.startswith(judged):
        raise SystemExit(f"Проверен коммит {judged[:8]}, а последний коммит PR – {head[:8]}. Проверь новый коммит")
    if len(text) > 140:
        raise SystemExit("GitHub хранит до 140 знаков, подробности оставь в PR")
    api("statuses/" + head, "-f", "context=" + step, "-f", "state=" + state, "-f", "description=" + text)
    print(f"Записано для {head[:8]}: {STEPS[step]} – {text}")


def merge(number):
    pull, found = inspect(number)
    if found:
        raise SystemExit(1)
    output("gh", "pr", "merge", str(pull["number"]), "--merge", "--match-head-commit", pull["headRefOid"])
    done = json.loads(output("gh", "pr", "view", str(pull["number"]), "--json", "state,mergeCommit"))
    if done["state"] != "MERGED":
        raise SystemExit("GitHub не подтвердил слияние: " + done["state"])
    print("Влито в main: " + done["mergeCommit"]["oid"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Допуск PR к слиянию")
    actions = parser.add_subparsers(dest="action", required=True)
    for name, about in (("check", "показать, чего не хватает"), ("merge", "проверить и влить")):
        actions.add_parser(name, help=about).add_argument("number", nargs="?", help="номер PR, по умолчанию PR этой ветки")
    note = actions.add_parser("record", help="записать пройденный шаг для последнего коммита PR")
    note.add_argument("step", choices=STEPS)
    note.add_argument("commit", help="коммит, который проверяли: его называет отчёт проверяющего")
    note.add_argument("text", help="кто и что проверил, до 140 знаков")
    note.add_argument("--failed", dest="state", action="store_const", const="failure", default="success", help="шаг не пройден")
    args = parser.parse_args()
    if args.action == "record":
        record(args.step, args.commit, args.text, args.state)
    elif args.action == "merge":
        merge(args.number)
    elif inspect(args.number)[1]:
        raise SystemExit(1)
