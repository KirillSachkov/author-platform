"""Check the platform verification route against an owned Mailpit/PostgreSQL stand."""
from http.cookies import SimpleCookie
import json
import re
import subprocess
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


def mailbox_code(status, email):
    mailbox = status["mailboxUrl"] + "/api/v1/"
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        messages = json.loads(request(mailbox + "messages")[2])["messages"]
        for message in messages:
            if any(recipient["Address"] == email for recipient in message["To"]):
                body = json.loads(request(mailbox + "message/" + message["ID"])[2])["Text"]
                return re.search(r"\b(\d{6})\b", body).group(1)
        time.sleep(0.1)
    raise AssertionError("Код не получен в Mailpit")


def sign_in(status, email):
    url = status["url"]
    headers = {"Origin": url, "Content-Type": "application/json"}
    assert request(url + "/api/v1/auth/request-code", {"email": email}, headers)[0] == 200
    code = mailbox_code(status, email)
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


def main():
    status = prepare_stand()
    observed = {"revision": status["revision"], "database": "PostgreSQL", "mail": "Mailpit"}
    observed["guest"], _ = check_role(status, 401)
    buyer = sign_in(status, f"reader-{uuid4().hex}@example.test")
    observed["buyer"], _ = check_role(status, 403, buyer)
    email = f"author-{uuid4().hex}@example.test"
    author = sign_in(status, email)
    check_role(status, 403, author)
    set_author(status, "grant", email)
    try:
        observed["author"], body = check_role(status, 200, author)
        assert f"<code>{status['revision']}</code>" in body
        assert '<a href="/account"><code>/account</code></a>' in body
        for issue in (23, 24, 25):
            card = body.split(f'<article id="check-{issue}">', 1)[1].split("</article>", 1)[0]
            assert "прежние сборки" in card.lower()
        assert "Запланировано" in body and "Личная приёмка ожидается" in body
        observed["public"] = json.loads(command(
            "docker", "exec", "-i", status["project"] + "-web-1",
            "node", "--input-type=module", "-e", PUBLIC_WEB, input=author))
    finally:
        set_author(status, "revoke", email)
    observed["revokedAuthor"], _ = check_role(status, 403, author)
    print(json.dumps(observed, ensure_ascii=False))


if __name__ == "__main__":
    main()
