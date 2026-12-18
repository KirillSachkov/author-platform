"""Combine actual owner operations from the controlled stands of a single build."""

from argparse import ArgumentParser
from pathlib import Path
import json
import re
import subprocess


sources = {"mcp": "MCP", "playback": "API", "privacy": "API"}


def write_actions(revision, source, actions):
    target = Path(".evidence") / ("stand-" + revision)
    target.mkdir(parents=True, exist_ok=True)
    report = dict(revision=revision, source=source, provider="controlled", actions=actions)
    (target / f"author-actions-{source}.json").write_text(json.dumps(report, indent=2))


def assess(revision, inventory, reports):
    if not re.fullmatch(r"[a-f0-9]{40}", revision) or inventory["revision"] != revision:
        raise ValueError("Реестр относится к другой сборке")
    expected = set(inventory["programmatic"])
    for commands in inventory["routes"].values():
        expected.update(commands)
    if not expected or inventory["passed"] is not True:
        raise ValueError("Нет проверенного реестра операций")
    if any(sorted(inventory[k]) != sorted(expected) for k in ("actions", "api")):
        raise ValueError("Интерфейс, API и MCP расходятся")
    if sorted(row["source"] for row in reports) != sorted(sources):
        raise ValueError("Нужен один отчёт каждого сценария")
    actions = {}
    blocked = []
    for report in reports:
        if report["revision"] != revision or report["provider"] != "controlled":
            raise ValueError("Другая среда или сборка")
        source = report["source"]
        for item in report["actions"]:
            command = item["command"]
            if command not in expected or command in actions:
                raise ValueError("Неизвестная или повторная операция")
            required = "mcp"
            if command.startswith("material_draft.video_"):
                required = "playback"
            if command == "programme.syncVideoPrivacy":
                required = "privacy"
            if source != required:
                raise ValueError("Другой сценарий для " + command)
            detail = dict(channel=sources[source], source=source, status=item["status"])
            if command == "material_draft.video_preview":
                if item["status"] != 409 or item.get("error") != "viewer_session_unverified":
                    raise ValueError("Изменился отказ в предпросмотре, сверь #64")
                blocked.append(command)
                detail.update(issue=64, error=item["error"])
            elif item["status"] != 200 or "error" in item:
                raise ValueError("Нет подтверждения операции " + command)
            actions[command] = detail
    missing = expected - actions.keys()
    if missing:
        raise ValueError("Не проверены операции " + ", ".join(sorted(missing)))
    return dict(
        revision=revision,
        provider="controlled",
        actions=actions,
        available=len(actions) - len(blocked),
        blocked=blocked,
    )


def collect(root, revision, *, local=False):
    # The editorial archive also contains the feature registry, so only it retains
    # the stand directory. Playback and progress archive that directory directly.
    folders = {
        "mcp": root / "editorial" / ("stand-" + revision),
        "playback": root / "playback",
        "privacy": root / "progress",
    }

    def read(name, source):
        file = name + ".json"
        expected = (root if local else folders[source]) / file
        if list(root.rglob(file)) != [expected]:
            raise ValueError("Нужен один файл из соответствующего сценария " + name)
        return json.loads(expected.read_text())

    inventory = read("author-inventory", "mcp")
    reports = []
    for source in sources:
        report = read("author-actions-" + source, source)
        if report["source"] != source:
            raise ValueError("Имя файла не соответствует сценарию " + source)
        reports.append(report)
    return assess(revision, inventory, reports)


if __name__ == "__main__":
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    parser = ArgumentParser()
    parser.add_argument("artifacts", type=Path, nargs="?")
    folder = parser.parse_args().artifacts
    target = Path(".evidence") / ("stand-" + revision)
    result = collect(folder or target, revision, local=folder is None)
    target.mkdir(parents=True, exist_ok=True)
    (target / "author-acceptance.json").write_text(json.dumps(result, indent=2, sort_keys=True))
    print("Проверено", len(result["actions"]), "доступно", result["available"])
    print("Ограничения", result["blocked"])
