"""Exercise scoped clients and their credentials on a synthetic, closed installation."""

import asyncio
import json
from pathlib import Path
import subprocess
from uuid import uuid4

from author_tls import installation_server, connect, setup
from cabinet_fixture import account, expect, output, revision, sql, status
from club_tariff_browser import tariff_browser
from controlled_evidence import report_passed
from author_parity import exercise, request, denied

assert status["telegramMode"] == "controlled" and status["mailMode"] == "local"
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
path = "delegation/profiles"
email, owner = account()
_, student = account()
checks = []
all_rights = [
    "read",
    "draft",
    "media",
    "publish",
    "trial",
    "send",
    "sales",
    "payments",
    "support",
    "rights",
    "analytics",
    "settings",
    "checks",
]


def view():
    return expect(200, path, session=owner)[1]


def add_client(fingerprint):
    with tariff_browser("author-add-158") as (browser, login, capture, proof):
        login(owner, "/author/clients")
        browser("set", "viewport", "390", "844")
        browser("wait", "#remote-fingerprint")
        browser("wait", "--text", "Тестовая установка")
        browser(
            "wait", "--fn", "document.querySelectorAll('#remote-register input:checked').length===0"
        )
        browser("fill", "#remote-fingerprint", fingerprint)
        browser("click", "#add-remote")
        browser("wait", "--text", "Выбери хотя бы одно действие")
        assert view()["profiles"] == []
        browser("check", "[name=grant][value=read]")
        browser("check", "[name=grant][value=draft]")
        browser(
            "eval",
            "document.querySelector('[name=grant][value=draft]').scrollIntoView({block:'center'})",
        )
        browser("eval", "document.querySelector('#remote-fingerprint').value=''")
        capture("author-permissions-mobile")
        browser("fill", "#remote-fingerprint", fingerprint)
        browser("click", "#add-remote")
        browser("wait", "--text", "Клиент подключён.")
        browser("wait", "#remote-list button")
        browser(
            "wait",
            "--fn",
            "!document.querySelector('#remote-fingerprint').value && !document.querySelector('[name=grant]:checked')",
        )
        assert view()["profiles"][0]["grants"] == ["read", "draft"]


def revoke_client(connection):
    with tariff_browser("author-revoke-158") as (browser, login, capture, proof):
        login(owner, "/author/clients")
        browser("set", "viewport", "1440", "1000")
        browser("wait", "#remote-list button")
        browser("click", "#client-activity summary")
        browser("eval", "document.querySelector('#remote-list').scrollIntoView({block:'center'})")
        browser("wait", "--text", connection)
        capture("author-activity-desktop")
        browser("record", "start", str((proof / "author-revoke.webm").resolve()))
        browser("click", "#remote-list button")
        browser("wait", "--text", "Доступ клиента отозван.")
        browser("wait", "--text", "Подключений пока нет.")
        browser(
            "eval", "document.querySelector('#profile-status').scrollIntoView({block:'center'})"
        )
        capture("author-revoked")
        browser("record", "stop")


async def transport(srv, identity):
    # The TLS trust store and target are checked before the first authenticated POST.
    async with connect(srv, "writer", trusted=False) as untrusted:
        assert (await untrusted.call_tool("author_context", {})).isError
    async with connect(srv, "writer", "live") as other:
        assert (await other.call_tool("author_context", {})).isError
    async with connect(srv, "writer") as writer:
        for mode in ("redirect", "other", "live"):
            srv.mode = mode
            assert (await writer.call_tool("author_context", {})).isError
        assert srv.calls == 0
        srv.mode = "redirect_command"
        assert (await writer.call_tool("author_context", {})).isError
        assert srv.calls == 1
        srv.mode = "normal"
        assert (await writer.call_tool("author_context", {})).isError
        assert srv.calls == 2
    assert view()["profiles"] == []
    checks.append(
        "Клиент с отдельным хранилищем доверия проверил TLS, адрес и среду до передачи ключа. Переадресации отклонены."
    )


def leakage(srv):
    snapshot = json.dumps(view()) + sql(
        "SELECT coalesce(json_agg(h)::text,'') FROM delegation_history h"
    )
    logs = subprocess.check_output(
        ["docker", "logs", status["project"] + "-api-1"], stderr=subprocess.STDOUT
    )
    logs += subprocess.check_output(
        ["docker", "logs", status["project"] + "-web-1"], stderr=subprocess.STDOUT
    )
    logs += (srv.directory / "client.log").read_bytes()
    for file in srv.directory.glob("*/author-platform/connection-*.json"):
        private = json.loads(file.read_text())["token"].encode()
        assert private not in logs and private not in snapshot.encode()
        for evidence in (Path(".evidence") / ("stand-" + revision)).glob("*.json"):
            assert private not in evidence.read_bytes()
    assert "Секрет черновика" not in snapshot


async def run(srv):
    state = view()
    target = state["endpoint"]
    assert target["environment"] == "test" and state["profiles"] == []
    identity = {**target, "accountId": state["accountId"]}
    first = setup(srv, target, "writer")
    assert first != setup(srv, target, "writer", "live")
    await transport(srv, identity)
    registration = {
        **identity,
        "action": "register",
        "fingerprint": first,
        "grants": ["read", "draft"],
    }
    expect(401, path, registration)
    expect(403, path, registration, student)
    for wrong in [
        dict(environment="live"),
        dict(accountId="another"),
        dict(installation=str(uuid4())),
    ]:
        expect(409, path, {**registration, **wrong}, owner)
    expect(400, path, {**registration, "grants": ["admin"]}, owner)
    add_client(first)
    writer_id = view()["profiles"][0]["connectionId"]
    expect(409, path, registration, owner)
    checks.append(
        "Подключение из кабинета на телефоне. Без выбора прав, с другой установкой, ролью и кабинетом получен отказ."
    )
    async with connect(srv, "writer") as writer:
        identity_reply = await request(writer, "author_context")
        assert identity_reply == {
            "accountId": identity["accountId"],
            "installation": target["installation"],
            "connected": True,
        }
        assert (await request(writer, "settings", "connection"))["connectionId"] == writer_id
        await denied(writer, "settings", "history")
        await denied(writer, "sales", "payments")
        await denied(writer, "support", "list")
        await denied(writer, "analytics", "report")
        await denied(writer, "checks", "diagnostics")
        await denied(writer, "programme", "publishProgramme", courseId=str(uuid4()), version=1)
        await denied(
            writer, "funnel", "test", slug="sample", expectedRevision=1, operationId=str(uuid4())
        )
        output(*role, "revoke", data=email)
        try:
            assert (await writer.call_tool("author_context", {})).isError
            await denied(writer, "programme", "list", error="author_required")
        finally:
            output(*role, "grant", data=email)
        second = setup(srv, target, "editor")
        added = expect(
            200, path, {**registration, "fingerprint": second, "grants": all_rights}, owner
        )[1]
        assert len(added["profiles"]) == 2
        editor_id = added["profiles"][0]["connectionId"]
        async with connect(srv, "editor") as editor:
            await request(
                editor, "settings", "disconnect", connectionId=writer_id, error="connection_changed"
            )
            await exercise(writer, editor, owner, srv)
            events = (await request(editor, "settings", "history"))["history"]
            assert any(row["status"] == 403 for row in events)
            assert any(row["status"] == 409 for row in events)
            assert any(row["status"] == 200 for row in events)
            assert (await request(editor, "settings", "disconnect", connectionId=editor_id)) == {
                "ok": True
            }
            assert (await editor.call_tool("author_context", {})).isError
        assert (await request(writer, "settings", "connection"))["grants"] == ["read", "draft"]
        assert len(view()["profiles"]) == 1
        revoke_client(writer_id)
        assert (await writer.call_tool("author_context", {})).isError
        await denied(writer, "programme", "list", error="sign_in_required")
    async with connect(srv, "writer") as again:
        assert (await again.call_tool("author_context", {})).isError
    expect(409, path, registration, owner)
    assert view()["profiles"] == []
    leakage(srv)
    checks.append(
        "Права на черновик не разрешили публикацию, пробу или отправку. Проверен отзыв роли и двух ключей по отдельности, в том числе после перезапуска клиента. Секреты в журнал не попали."
    )


output(*role, "grant", data=email)
try:
    with installation_server() as srv:
        asyncio.run(run(srv))
    checks.append(
        "Клиенты сверили кабинет с MCP по всем 11 семействам команд, включая конфликт версий, отказы и потерю ответа."
    )
    report_passed(158, "author-remote.json", checks)
finally:
    output(*role, "revoke", data=email)
