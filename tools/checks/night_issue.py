"""Report a red night run of Harness: one open Issue holds the failures until somebody closes it.

  night_issue.py RUN_ID
"""
import json
import os
import subprocess
import sys

REPOSITORY = os.environ.get("GITHUB_REPOSITORY") or "KirillSachkov/author-platform"
TITLE = "Ночной прогон Harness не прошёл"
MARK = "<!-- harness-night -->"
AUTHOR = "github-actions[bot]"


def api(path, data=None):
    command = ["gh", "api", f"repos/{REPOSITORY}/{path}"]
    if data is not None:
        command[2:2] = ["--method", "POST", "--input", "-"]
    reply = subprocess.run(command, input=None if data is None else json.dumps(data), check=True, stdout=subprocess.PIPE, text=True)
    return json.loads(reply.stdout)


def failures(run):
    """Everything that neither succeeded nor was left out. The last job only repeats what the others say."""
    jobs = [job for job in api(f"actions/runs/{run['id']}/jobs?per_page=100")["jobs"]
            if job["conclusion"] not in ("success", "skipped")]
    return [job for job in jobs if job["name"] != "Harness"] or jobs


def describe(run):
    lines = [f"- `{job['name']}` – {job['conclusion']}, [журнал]({job['html_url']})" for job in failures(run)]
    return (f"[Прогон {run['id']}]({run['html_url']}) на коммите {run['head_sha']} закончился так: {run['conclusion']}.\n\n"
            + ("\n".join(lines) or "Ни одно задание не сообщило о сбое: прогон остановлен целиком."))


def report(run):
    if run["conclusion"] == "success":
        return
    text = describe(run)
    # The repository is public, so the text alone does not make an Issue ours.
    ours = [issue["number"] for issue in api("issues?state=open&sort=created&direction=desc&per_page=100")
            if issue["user"]["login"] == AUTHOR and "pull_request" not in issue and MARK in (issue["body"] or "")]
    if ours:
        api(f"issues/{ours[0]}/comments", dict(body=text))
        return
    existing = {label["name"] for label in api("labels?per_page=100")}
    api("issues", dict(title=TITLE, labels=[name for name in ("idea", "bug") if name in existing], body=f"""{MARK}
Полный набор проверок идёт ночью, если в `main` появились коммиты. Он нашёл сбой.

{text}

## Что должно работать

- [ ] Причина названа: ошибка продукта, теста или инфраструктуры.
- [ ] Полный прогон `main` зелёный: дождись ночи или запусти Harness вручную.

Следующий сбой добавится сюда комментарием, пока задача открыта."""))


if __name__ == "__main__":
    report(api(f"actions/runs/{int(sys.argv[1])}"))
