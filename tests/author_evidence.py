"""Combine actual owner operations from the controlled stands of a single build."""

from pathlib import Path
import json
import re
import subprocess
import sys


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


def collect(root, revision):
    def read(name):
        files = list(root.rglob(name + ".json"))
        if len(files) != 1:
            raise ValueError("Нужен один файл " + name)
        return json.loads(files[0].read_text())

    inventory = read("author-inventory")
    reports = []
    for source in sources:
        report = read("author-actions-" + source)
        if report["source"] != source:
            raise ValueError("Имя файла не соответствует сценарию " + source)
        reports.append(report)
    return assess(revision, inventory, reports)


if __name__ == "__main__":
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    result = collect(Path(sys.argv[1]), revision)
    target = Path(".evidence") / ("stand-" + revision)
    target.mkdir(parents=True, exist_ok=True)
    (target / "author-acceptance.json").write_text(json.dumps(result, indent=2, sort_keys=True))
    print("Проверено", len(result["actions"]), "доступно", result["available"])
    print("Ограничения", result["blocked"])
