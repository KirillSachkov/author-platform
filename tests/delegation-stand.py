"""Exercise two independent MCP SDK clients on an owned synthetic stand."""
import asyncio
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from datetime import date
from http.cookies import SimpleCookie
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def output(*args, **options):
    return subprocess.check_output(args, text=True, **options).strip()


light = ["--light"] if "--light" in sys.argv else []
status = json.loads(output("./stand", "status", *light))
revision = output("git", "rev-parse", "HEAD")
assert status["owned"] and status["health"] == "ready" and status["revision"] == revision
assert status["mailMode"] == "local"
project = status["project"]
origin = status["url"]
email = f"author-{uuid4().hex}@example.test"


def api(path, expected, data=None, cookie=None):
    headers = {"Origin": origin, "Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    req = Request(origin + "/api/v1/" + path, headers=headers,
                  data=json.dumps(data).encode() if data is not None else None)
    try:
        response = urlopen(req, timeout=10)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == expected, (path, response.status, expected)
        return response.headers, json.load(response)


def mail(path):
    with urlopen(status["mailboxUrl"] + "/api/v1/" + path, timeout=5) as response:
        return json.load(response)


def login(address):
    api("auth/request-code", 200, {"email": address})
    for _ in range(50):
        for message in mail("messages")["messages"]:
            if any(to["Address"] == address for to in message["To"]):
                code = re.search(r"\b\d{6}\b", mail("message/" + message["ID"])["Text"]).group()
                headers, _ = api("auth/sign-in", 200, {"email": address, "code": code})
                cookies = SimpleCookie()
                for value in headers.get_all("Set-Cookie"):
                    cookies.load(value)
                return "; ".join(f"{key}={value.value}" for key, value in cookies.items())
        time.sleep(0.1)
    raise AssertionError("Mailpit delivery timed out")


def role(action, address=email):
    output("docker", "exec", "-i", project + "-api-1", "node", "dist/apps/server/author.js", action, input=address)


def persisted(statement, *variables):
    return output("docker", "exec", "-i", project + "-postgres-1", "psql", "-XAt", "-U", "platform",
                  "-v", "ON_ERROR_STOP=1", *variables, input=statement)


def fingerprint_for(account):
    return persisted("SELECT fingerprint FROM delegation_connections WHERE account_id = :'account';",
                     "-v", "account=" + account)


@contextmanager
def previous_author_connection():
    address = f"previous-{uuid4().hex}@example.test"
    session = login(address)
    digest = hashlib.sha256(os.urandom(32)).hexdigest()
    role("grant", address)
    try:
        api("delegation/connect", 200, {"fingerprint": digest}, session)
        _, context = api("delegation/context", 200, cookie=session)
        role("revoke", address)
        yield
        assert fingerprint_for(context["accountId"]) == digest
    finally:
        role("grant", address)
        try:
            api("delegation/revoke", 200, {}, session)
        finally:
            role("revoke", address)


async def verify(directory):
    global origin
    env = {**os.environ, "XDG_CONFIG_HOME": directory}
    fingerprint = output("./author-mcp", "setup", project, env=env)
    private = json.loads((Path(directory) / "author-platform/connection.json").read_text())["token"]
    assert hashlib.sha256(private.encode()).hexdigest() == fingerprint
    registration = {"fingerprint": fingerprint}
    cookie = login(email)
    for actor, code in [(None, 401), (cookie, 403)]:
        api("delegation/context", code, cookie=actor)
        api("delegation/connect", code, registration, actor)
        api("delegation/revoke", code, {}, actor)
    role("grant")
    try:
        _, web = api("delegation/context", 200, cookie=cookie)
        assert web["connected"] is False
        assert api("delegation/connect", 200, registration, cookie)[1] == {"ok": True}
        account = web["accountId"]
        expected = {"accountId": account, "connected": True, "installation": project}
        assert api("delegation/context", 200, cookie=cookie)[1] == expected
        assert fingerprint_for(account) == fingerprint
        node = await asyncio.create_subprocess_exec("node", "dist/tests/mcp-sdk-client.js", env=env,
                     stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)
        async def read_node():
            node.stdin.write(b"read\n")
            await node.stdin.drain()
            raw = await asyncio.wait_for(node.stdout.readline(), 45)
            assert private.encode() not in raw
            return json.loads(raw)

        try:
            assert (await read_node())["structuredContent"] == expected
            output("./stand", "stop", *light)
            # Keep the former publishing port reserved during restart.
            with socket.socket() as reserved:
                reserved.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                reserved.bind(("127.0.0.1", urlparse(origin).port))
                restored = json.loads(output("./stand", "up", *light))
            assert restored["owned"] and restored["revision"] == revision and restored["project"] == project
            assert restored["mailMode"] == "local" and restored["url"] != origin
            origin = restored["url"]
            assert api("delegation/context", 200, cookie=cookie)[1] == expected
            params = StdioServerParameters(command="./author-mcp", env={"XDG_CONFIG_HOME": directory})
            async with stdio_client(params) as streams, ClientSession(*streams) as python:
                await python.initialize()
                async def read_python():
                    reply = await python.call_tool("author_context", {})
                    assert private not in reply.model_dump_json()
                    return reply
                assert (await read_python()).structuredContent == expected
                assert (await read_node())["structuredContent"] == expected
                async def denied_both():
                    ts = await read_node()
                    py = await read_python()
                    assert ts["isError"] and ts["content"] == [{"type": "text", "text": "Доступ закрыт."}]
                    assert py.isError and len(py.content) == 1 and py.content[0].text == "Доступ закрыт."
                role("revoke")
                await denied_both()
                role("grant")
                assert (await read_python()).structuredContent == expected
                assert (await read_node())["structuredContent"] == expected
                assert api("delegation/revoke", 200, {}, cookie)[1] == {"ok": True}
                await denied_both()
                assert api("delegation/context", 200, cookie=cookie)[1] == web
                assert fingerprint_for(account) == ""
        finally:
            node.stdin.close()
            await asyncio.wait_for(node.wait(), 10)
        tracked = subprocess.run(["git", "grep", "--quiet", "--fixed-strings", "-f", "-", "HEAD"],
                                 input=private + "\n", text=True)
        assert tracked.returncode == 1, "Private token in tracked files or scan unavailable"
        for path in Path(".evidence").rglob("*"):
            if path.is_file():
                assert private.encode() not in path.read_bytes(), "Private token in evidence"
    finally:
        role("revoke")


assert persisted("SELECT count(*) FROM identity.author;") == "0", "Requires an isolated stand"
with TemporaryDirectory() as directory, previous_author_connection():
    asyncio.run(verify(directory))
result = {"revision": revision, "provider": "controlled", "mail": "Mailpit", "database": "PostgreSQL",
                  "clients": ["TypeScript SDK", "Python SDK"], "guest": 401, "buyer": 403, "author": 200,
                  "standStopUpChangedPort": True, "secretAbsentFromTrackedFilesAndEvidence": True, "sameContextAfterRestart": True, "roleRechecked": True, "bothDeniedAfterRevoke": True,
                  "webAuthorAfterRevoke": 200, "persistedDigestChecked": True, "secretAbsentFromReplies": True}


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.close()
            temp.chmod(0o644)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


root = Path(".evidence")
reference = f"stand-{revision}/delegation.json"
save_json(root / reference, result)
registry = root / "feature-checks/29.json"
local = json.loads(registry.read_text()) if registry.exists() else {"ownerAcceptance": []}
entry = {"revision": revision, "date": date.today().isoformat(), "result": "passed", "provider": "controlled",
         "actual": "Два MCP-клиента прочитали один кабинет после stop/up со сменой порта. Оба получили отказ после отзыва. Кабинет автора доступен, секрет отсутствует в ответах и проверенных файлах.",
         "reference": reference}
history = local.setdefault("evidence", [])
if not history or history[-1] != entry:
    history.append(entry)
save_json(registry, local)
print(json.dumps(result))
