"""Check the platform verification route against an owned Mailpit/PostgreSQL stand."""
import argparse
from datetime import date
from http.cookies import SimpleCookie
import json
from pathlib import Path
import re
import subprocess
from tempfile import NamedTemporaryFile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


ROUTE = "/author/verification"
LINK = f'href="{ROUTE}"'
PUBLIC_WEB = """
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const cookie = readFileSync(0, "utf8");
const server = spawn(process.execPath, ["dist/apps/web/web.js"], {
  env: { ...process.env, PORT: "0", PLATFORM_VERIFICATION: "" },
  stdio: ["ignore", "pipe", "inherit"],
});
const exit = once(server, "exit");
const lines = createInterface({ input: server.stdout });
try {
  const [line] = await Promise.race([
    once(lines, "line", { signal: AbortSignal.timeout(5000) }),
    exit.then(() => assert.fail("Public web exited before listening")),
  ]);
  const port = /^Web listening on (\\d+)$/.exec(line)?.[1];
  assert(port);
  const origin = "http://127.0.0.1:" + port;
  const headers = { Cookie: cookie };
  const author = await fetch(origin + "/api/v1/author", { headers });
  assert.equal(author.status, 200);
  assert.equal((await author.json()).role, "author");
  const direct = await fetch(origin + "/author/verification", { headers });
  assert.equal(direct.status, 404);
  assert.doesNotMatch(await direct.text(), /Вход по почтовому коду/);
  const home = await fetch(origin + "/", { headers });
  assert.equal(home.status, 200);
  assert.doesNotMatch(await home.text(), /Проверка платформы/);
  console.log(JSON.stringify({ authorApi: author.status, route: direct.status, homeLink: false }));
} finally {
  server.kill();
  await exit;
}
"""


def command(*args, **options):
    return subprocess.check_output(args, text=True, **options).strip()


def request(url, data=None, headers=None):
    request = Request(url, data=None if data is None else json.dumps(data).encode(),
                      headers=headers or {})
    try:
        response = urlopen(request, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.headers, response.read().decode()


def prepare_stand():
    status = json.loads(command("./stand", "status"))
    revision = command("git", "rev-parse", "HEAD")
    assert status["owned"] and status["health"] == "ready" and status["revision"] == revision
    assert status["mailMode"] == "local", "Для синтетических писем требуется Mailpit"
    return status


def mailbox_code(status, email, previous=frozenset()):
    mailbox = status["mailboxUrl"] + "/api/v1/"
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        messages = json.loads(request(mailbox + "messages")[2])["messages"]
        for message in messages:
            if message["ID"] not in previous and any(recipient["Address"] == email for recipient in message["To"]):
                body = json.loads(request(mailbox + "message/" + message["ID"])[2])["Text"]
                return re.search(r"\b(\d{6})\b", body).group(1)
        time.sleep(0.1)
    raise AssertionError("Код не получен в Mailpit")


def sign_in(status, email):
    url = status["url"]
    headers = {"Origin": url, "Content-Type": "application/json"}
    messages = json.loads(request(status["mailboxUrl"] + "/api/v1/messages")[2])["messages"]
    previous = {message["ID"] for message in messages}
    assert request(url + "/api/v1/auth/request-code", {"email": email}, headers)[0] == 200
    code = mailbox_code(status, email, previous)
    result, reply, _ = request(url + "/api/v1/auth/sign-in", {"email": email, "code": code}, headers)
    assert result == 200
    cookies = SimpleCookie()
    for value in reply.get_all("Set-Cookie", []):
        cookies.load(value)
    assert cookies and all(morsel["httponly"] for morsel in cookies.values())
    return "; ".join(f"{key}={morsel.value}" for key, morsel in cookies.items())


def set_author(status, action, email):
    command("docker", "exec", "-i", status["project"] + "-api-1",
            "node", "dist/apps/server/author.js", action, input=email + "\n")


def check_role(status, expected, cookie=None):
    url = status["url"]
    headers = {"Cookie": cookie} if cookie else {}
    direct, meta, body = request(url + ROUTE, headers=headers)
    assert direct == expected, (direct, expected)
    assert meta["Cache-Control"] == "no-store"
    allowed = direct == 200
    assert ("Вход по почтовому коду" in body) == allowed
    home, _, home_body = request(url + "/", headers=headers)
    assert home == 200 and ((LINK in home_body) == allowed)
    return {"route": direct, "homeLink": allowed}, body


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(value, file, ensure_ascii=False, indent=2)
            file.write("\n")
            file.close()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def publish_result(report, observed):
    root = Path(".evidence").resolve()
    reference = report.resolve().relative_to(root).as_posix()
    registry = root / "feature-checks" / "26.json"
    assert report.resolve() != registry
    save_json(report, observed)
    local = json.loads(registry.read_text()) if registry.exists() else {}
    entries = local.setdefault("evidence", [])
    entry = {
        "revision": observed["revision"], "date": date.today().isoformat(),
        "result": "passed", "provider": "controlled", "reference": reference,
        "actual": "PostgreSQL и Mailpit. Гость 401, покупатель 403, автор 200, "
                  "отозванный автор 403, публичный маршрут 404.",
    }
    if not entries or entries[-1] != entry:
        entries.append(entry)
    save_json(registry, local)


def check_registry(body, revision):
    scenarios = [json.loads(path.read_text()) for path in Path("docs/design/feature-checks").glob("[0-9]*.json")]
    cards = dict(re.findall(r'<article id="check-(\d+)">(.*?)</article>', body, re.S))
    assert set(cards) == {str(row["issue"]) for row in scenarios}
    for row in scenarios:
        issue = str(row["issue"])
        card = cards[issue]
        local_path = Path(".evidence/feature-checks") / (issue + ".json")
        local = json.loads(local_path.read_text()) if local_path.exists() else {}
        def current(key):
            return [entry for entry in row.get(key, []) + local.get(key, [])
                    if entry["revision"].lower() == revision]
        expected = row["status"]
        if expected == "available" and current("evidence"):
            latest = {entry["provider"]: entry["result"]
                      for entry in sorted(current("evidence"), key=lambda entry: entry["date"])}
            expected = "failed" if "failed" in latest.values() else "passed"
        assert f'data-status="{expected}"' in card, issue
        assert ("Личная приёмка ожидается." in card) == (not current("ownerAcceptance")), issue


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, help="JSON-отчёт внутри .evidence")
    args = parser.parse_args()
    status = prepare_stand()
    observed = {"revision": status["revision"], "database": "PostgreSQL", "mail": "Mailpit"}
    observed["guest"], _ = check_role(status, 401)
    buyer = sign_in(status, f"reader-{uuid4().hex}@example.test")
    observed["buyer"], _ = check_role(status, 403, buyer)
    email = "verification-author@example.test"
    author = sign_in(status, email)
    set_author(status, "grant", email)
    try:
        observed["author"], body = check_role(status, 200, author)
        assert f"<code>{status['revision']}</code>" in body
        assert '<a href="/account"><code>/account</code></a>' in body
        historical = {
            23: "0cdd3758e09165c749271a34e5dc0fbbf41dd419",
            24: "2496010f804bbb6f42d9cbf14075468414776f93",
            25: "cfebc9cf05338be6ea83b7fcaec6a9c202b4fbc5",
        }
        for issue, prior_revision in historical.items():
            card = body.split(f'<article id="check-{issue}">', 1)[1].split("</article>", 1)[0]
            details = card.split("<details>", 1)[1].split("</details>", 1)[0]
            assert f"<code>{prior_revision}</code>" in details, issue
        check_registry(body, status["revision"])
        observed["public"] = json.loads(command(
            "docker", "exec", "-i", status["project"] + "-web-1",
            "node", "--input-type=module", "-e", PUBLIC_WEB, input=author))
    finally:
        set_author(status, "revoke", email)
    observed["revokedAuthor"], _ = check_role(status, 403, author)
    report = args.report or Path(".evidence") / f"stand-{status['revision']}" / "feature-checks.json"
    publish_result(report, observed)
    set_author(status, "grant", email)
    try:
        _, body = check_role(status, 200, author)
        card = body.split('<article id="check-26">', 1)[1].split("</article>", 1)[0]
        assert '<span class="status" data-status="passed">Проверено</span>' in card
        assert f"<code>{status['revision']}</code>" in card and report.name in card
    finally:
        set_author(status, "revoke", email)
    print(json.dumps(observed, ensure_ascii=False))


if __name__ == "__main__":
    main()
