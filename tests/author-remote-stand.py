"""Exercise scoped clients and their credentials on a synthetic, closed installation."""

import argparse
import asyncio
import json
from pathlib import Path
import subprocess
from hashlib import sha256
import secrets
from urllib.request import Request, urlopen
from uuid import uuid4

from author_tls import installation_server, connect, setup
from cabinet_fixture import account, expect, output, revision, sql, status, web
from club_tariff_browser import tariff_browser
from controlled_evidence import report_passed
from author_parity import exercise, request, denied

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--acceptance", action="store_true", help="включить управляемый банк и сверку всех операций"
)
args = parser.parse_args()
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


def isolated_scope(srv, identity, fingerprint):
    # A separate process only. The installation and PostgreSQL are the same synthetic
    # fixture. No external service, Docker reconfiguration or live endpoint is used.
    def key(name):
        return json.loads(
            (
                srv.directory / "writer" / "author-platform" / ("connection-" + name + ".json")
            ).read_text()
        )["token"]

    program = """import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {handleDelegation} from "./dist/apps/server/modules/delegation/index.js";
import {dispatchAuthorCall} from "./dist/apps/server/owner-commands.js";
import {profilesPath,invokePath,localInvokePath} from "./dist/packages/contracts/author-connections.js";
const {cookie,test,live,identity,fingerprint}=JSON.parse(readFileSync(0,'utf8'));
const target={installation:identity.installation,environment:"live"};
const context={tool:"author_context"};
async function post(path,headers,body,expected) {
 const req=new Request("http://127.0.0.1"+path,{method:"POST",
   headers:{"content-type":"application/json",...headers},body:JSON.stringify(body)});
 const result=await handleDelegation(req,dispatchAuthorCall);
 assert.equal(result.status,expected,path+" "+result.status);
 if(expected===200)return result.json();
}
const user={...target,accountId:identity.accountId};
const call = (key,operation,status,env=target)=>post(invokePath,{authorization:"Bearer remote-"+key},{...env,call:operation},status);
const connected=await post(profilesPath,{cookie},{...user,action:"register",fingerprint,grants:["read","checks"]},200);
assert.equal(connected.profiles.length,1);
const id=connected.profiles[0].connectionId;
await call(test,context,401);
await call(live,context,403,{...target,environment:"test"});
await post(localInvokePath,{authorization:"Bearer "+test},{call:context},401);
await post(profilesPath,{authorization:"Bearer remote-"+live},{...user,action:"revoke",connectionId:id},403);
assert.equal((await call(live,context,200)).accountId,user.accountId);
await call(live,{tool:"programme",command:{action:"create",title:"Отказ"}},403);
await call(live,{tool:"checks",command:{action:"reports"}},404);
assert.equal((await post(profilesPath,{cookie},{...user,action:"revoke",connectionId:id},200)).profiles.length,0);
await call(live,context,401);
"""
    data = dict(
        cookie=owner, test=key("test"), live=key("live"), identity=identity, fingerprint=fingerprint
    )
    output(
        "docker",
        "exec",
        "-i",
        "-e",
        "AUTHOR_AGENT_ENVIRONMENT=live",
        status["project"] + "-api-1",
        "node",
        "--input-type=module",
        "-e",
        program,
        data=json.dumps(data),
    )


def mixed_history():
    token = secrets.token_urlsafe(32)
    digest = sha256(token.encode()).hexdigest()
    assert not view()["localConnected"]
    with urlopen(
        Request(web + "/author/settings", headers={"Cookie": owner}), timeout=10
    ) as response:
        html = response.read().decode()
        assert "Подключено" in html.split("Агентские клиенты", 1)[1].split("</a>", 1)[0]
    expect(200, "delegation/connect", dict(fingerprint=digest), owner)
    try:
        assert view()["localConnected"]
        answer = output(
            "docker",
            "exec",
            "-i",
            status["project"] + "-api-1",
            "node",
            "dist/apps/server/delegated-read.js",
            data=token,
        )
        assert json.loads(answer)["status"] == 200
        assert {entry["environment"] for entry in view()["history"]} == {"test", "local"}
    finally:
        expect(200, "delegation/revoke", {}, owner)
    assert not view()["localConnected"] and len(view()["profiles"]) == 1


def recorded_actions(identity, writer, editor, publisher):
    # The cabinet history shows only the latest 100 calls. Read every confirmed
    # operation for these disposable clients without exporting identifiers.
    from author_evidence import write_actions

    names = sql(
        """SELECT DISTINCT CASE WHEN tool='author_context' THEN tool
                           ELSE tool || '.' || action END
           FROM delegation_history
           WHERE account_id=:'owner' AND environment='test' AND installation=:'installation'
             AND connection_id IN (:'writer', :'editor', :'publisher') AND status=200
           ORDER BY 1""",
        owner=identity["accountId"],
        installation=identity["installation"],
        writer=writer,
        editor=editor,
        publisher=publisher,
    ).splitlines()
    # Registration and profile revocation belong to the cabinet alone.
    profile_events = {"settings.register", "settings.revoke"}
    assert profile_events <= set(names)
    assert "author_context" in names and "settings.disconnect" in names
    calls = [dict(command=name, status=200) for name in names if name not in profile_events]
    write_actions(revision, "mcp", calls)


async def run(srv):
    state = view()
    target = state["endpoint"]
    assert target["environment"] == "test" and state["profiles"] == []
    identity = {**target, "accountId": state["accountId"]}
    first = setup(srv, target, "writer")
    separate = setup(srv, target, "writer", "live")
    assert first != separate
    await transport(srv, identity)
    registration = {
        **identity,
        "action": "register",
        "fingerprint": first,
        "grants": ["read", "draft"],
    }
    expect(401, path, registration)
    expect(403, path, registration, student)
    expect(403, "courses/knowledge?author=1", session=student)
    for wrong in [
        dict(environment="live"),
        dict(accountId="another"),
        dict(installation=str(uuid4())),
    ]:
        expect(409, path, {**registration, **wrong}, owner)
    expect(400, path, {**registration, "grants": ["admin"]}, owner)
    add_client(first)
    isolated_scope(srv, identity, separate)
    writer_id = view()["profiles"][0]["connectionId"]
    mixed_history()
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
        srv.mode = "other_reply"
        assert (await writer.call_tool("author_context", {})).isError
        assert (await writer.call_tool("settings", {"command": {"action": "connection"}})).isError
        srv.mode = "normal"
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
            registered = {
                **registration,
                "fingerprint": setup(srv, target, "publisher"),
                "grants": ["read", "publish"],
            }
            third = expect(200, path, registered, owner)[1]["profiles"][0]["connectionId"]
            async with connect(srv, "publisher") as publisher:
                resource = await request(writer, "club", "saveResource", draft=dict(
                    title="Лампа", url="https://example.test/lamp", description="Выбрать свет",
                    type="Сайт", topics=["Дизайн"]))
                key = resource["id"]
                async def saved():
                    return next(r for r in (await request(writer, "club", "resources"))["resources"] if r["id"] == key)
                await denied(writer, "club", "publishResource", id=key, version=resource["version"])
                assert await saved() == resource and resource["published"] is None
                public = await request(publisher, "club", "publishResource", id=key, version=resource["version"])
                await denied(writer, "club", "hideResource", id=key, version=public["version"])
                assert await saved() == public and public["published"] == resource["draft"]
                material = await request(writer, "material_draft", "create", title="Схема света")
                attached = await request(writer, "material_draft", "append", materialId=material["id"],
                                         body=dict(kind="resource", text="Настрой свет", resourceId=key))
                block = attached["draft"]["blocks"][0]
                placement = dict(materialId=material["id"], blockId=block["id"], version=block["version"])
                await denied(publisher, "material_draft", "removeResource", **placement)
                removed = await request(writer, "material_draft", "removeResource", **placement)
                assert removed["draft"]["blocks"] == []
                hidden = await request(publisher, "club", "hideResource", id=key, version=public["version"])
                assert hidden["published"] is None
                events = await exercise(writer, editor, publisher, owner, srv)
                await request(publisher, "settings", "disconnect", connectionId=third)
            events.extend((await request(editor, "settings", "history"))["history"])
            assert all(row["environment"] == "test" for row in events)
            entries = {
                (row["connectionId"], row["tool"], row["action"], row["status"]) for row in events
            }
            assert {
                (third, "programme", "live.record", 403),
                (writer_id, "funnel", "compose", 403),
                (writer_id, "funnel", "confirm", 403),
                (editor_id, "funnel", "confirm", 200),
                (editor_id, "sales", "setClubSales", 409),
                (editor_id, "checks", "record", 200),
            } <= entries
            if args.acceptance:
                from author_release import release_operations

                await release_operations(owner, writer, editor)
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
    if args.acceptance:
        recorded_actions(identity, writer_id, editor_id, third)
    leakage(srv)
    checks.append(
        "Права на черновик не разрешили публикацию, пробу или отправку. Для выдачи записи эфира потребовалось отдельное право. Проверен отзыв роли и трёх ключей по отдельности, в том числе после перезапуска клиента. Секреты в журнал не попали."
    )


if args.acceptance:
    from support_bank_fixture import setup as controlled_bank

    controlled_bank()

output(*role, "grant", data=email)
try:
    with installation_server() as srv:
        asyncio.run(run(srv))
    checks.append(
        "Клиенты сверили кабинет с MCP по всем 13 семействам команд, включая конфликт версий, отказы и потерю ответа."
    )
    report_passed(158, "author-remote.json", checks)
finally:
    output(*role, "revoke", data=email)
