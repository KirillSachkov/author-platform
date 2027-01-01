"""Synthetic club library via the public web proxy. Never log codes, sessions or payloads."""
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from hashlib import sha256
import json
import sys
import time
from club_library_fixture import expire_while_loading
from stand_lock import hold_lock
from io import BytesIO
from zipfile import ZipFile
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory
from threading import Barrier
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, db, expect, sql, output, revision, status, web

root = "courses/club-library"
from cabinet_fixture import cookie
if sql("SELECT count(*) FROM identity.author WHERE user_id='local-author'") == "1":
    email, owner = None, cookie(expect(200, "auth/local-role", dict(role="author"))[0])
else:
    email, owner = account()
_, member = account()
_, other = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
bundle = json.loads(Path("tests/fixtures/club-library.json").read_text())
bundle["id"] = "case-" + uuid4().hex
for path, text in {
    "sample/handbook/nested/example.md": "# Пример\n",
    "sample/skills/week/SKILL.md": "# Пробный навык\n",
    "sample/AGENTS.md": "Synthetic example only.\n",
    "sample/data/rows.csv": "name,number\n" + "example,1\n" * 10000,
    "sample/tools/demo.mjs": 'throw new Error("data only");\n',
    "sample/handbook/nested/table.md": "Пример\n" * 8000,
}.items():
    bundle["components"][0]["files"].append(dict(
        path=path, data=text, sha256=sha256(text.encode()).hexdigest()))
key = dict(id=bundle["id"], version=bundle["version"])


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()


def call(path="", body=None, cookie=None, expected=200, headers=None, raw=False):
    fields = {"Content-Type": "application/json"}
    if cookie:
        fields.update(Origin=web, Cookie=cookie)
    fields.update(headers or {})
    req = Request(web + "/api/v1/" + root + path, headers=fields,
                  data=compact(body) if body is not None else None)
    try:
        response = urlopen(req, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        assert response.status in (expected if isinstance(expected, tuple) else (expected,)), (path, response.status, expected)
        assert "no-store" in response.headers["Cache-Control"]
        if path == "/download" and response.status == 200:
            assert response.headers["Content-Type"] == "application/zip"
            assert response.headers["Content-Disposition"].startswith('attachment; filename="case-')
            assert response.headers["X-Content-Type-Options"] == "nosniff"
        data = response.read()
        return data if raw else json.loads(data)


def author(action, expected=200, **fields):
    return call("/author", dict(action=action, **fields), owner, expected)


def upload_limit():
    large = dict(deepcopy(bundle), id="limit-" + uuid4().hex)
    files = large["components"][0]["files"]
    for i in range(3):
        data = "x" * (128 * 1024 if i < 2 else 1)
        files.append(dict(path=f"extra/{i}.txt", data=data, sha256=sha256(data.encode()).hexdigest()))
    last = files[-1]
    last["data"] += "x" * (512 * 1024 - len(compact(large)))
    last["sha256"] = sha256(last["data"].encode()).hexdigest()
    assert len(compact(large)) == 512 * 1024
    author("uploadBundle", bundle=large)
    last["data"] += "x"
    last["sha256"] = sha256(last["data"].encode()).hexdigest()
    author("uploadBundle", 400, bundle=large)
    # The envelope fits both halves (delivery and showcase) plus 4 KiB.
    command = dict(action="uploadBundle", bundle=large, extra="x" * 4096)
    assert len(compact(command)) == 528431
    call("/author", command, owner, 400)
    limit = 1024 * 1024 + 4096
    command["extra"] += "x" * (limit - len(compact(command)))
    assert len(compact(command)) == limit
    call("/author", command, owner, 400)
    command["extra"] += "x"
    call("/author", command, owner, 413)


summary = dict(summary="Собрать записи", website="https://example.org/notes",
               diagram=dict(kind="layers", nodes=["Мысль", "Запись", "Итог"], caption="От мысли к итогу"))


def editions():
    call("/author", {"action": "bundles"}, member, 403)
    damaged = deepcopy(bundle)
    damaged["components"][0]["files"][0]["data"] += "!"
    author("uploadBundle", 400, bundle=damaged)
    saved = author("uploadBundle", bundle=bundle)
    assert saved["active"] is None and saved["revision"] == 0
    assert author("previewBundle", **key)["bundle"] == bundle
    assert sql("""SELECT (bundle ?| array['collections','introComponentId','guideComponentId']) OR
               ((bundle->'components'->0) ? 'tags') FROM catalogue_library_editions
               WHERE id=:'id' AND version='1.2.0'""",id=key["id"]) == "f"
    retagged = dict(deepcopy(bundle),version="1.2.1")
    retagged["components"][0]["tags"] = ["tool"]
    author("uploadBundle",409,bundle=retagged)
    assert saved in author("bundles")["editions"]
    author("uploadBundle", 409, bundle=dict(bundle, title="Замена"))
    first = author("publishBundle", **key, expectedRevision=0)
    assert first["active"] == key["version"]
    newer = deepcopy(bundle)
    newer["version"] = "1.3.0"
    newer["components"][0]["instructions"]["setup"] += " Шаг два."
    author("uploadBundle", 409, bundle=newer)
    newer["components"][0]["version"] = "1.0.1"
    assert author("uploadBundle", bundle=newer)["active"] == key["version"]
    with_overview = dict(deepcopy(newer), version="1.5.0")
    note = with_overview["components"][0]
    note["overview"] = summary
    author("uploadBundle", 409, bundle=with_overview)
    note["version"] = "1.1.0"
    author("uploadBundle", bundle=with_overview)
    assert author("previewBundle", id=key["id"], version="1.5.0")["bundle"] == with_overview
    # A rollback must still see strict v1 JSON, without unknown keys.
    assert sql("""SELECT (bundle->'components'->0) ? 'overview'
                 FROM catalogue_library_editions WHERE id=:'id' AND version='1.5.0'""", id=key["id"]) == "f"
    note.pop("overview")
    author("uploadBundle", 409, bundle=dict(with_overview, version="1.5.1"))
    relinked = dict(deepcopy(newer), version="1.4.0")
    review = next(part for part in relinked["components"] if part["id"] == "review")
    review["optional"] = []
    author("uploadBundle", 409, bundle=relinked)
    author("publishBundle", 409, id=key["id"], version="1.3.0", expectedRevision=0)
    author("publishBundle", id=key["id"], version="1.3.0", expectedRevision=1)
    assert author("hideBundle", id=key["id"], version="1.3.0", expectedRevision=2)["active"] is None
    assert author("publishBundle", **key, expectedRevision=3)["active"] == key["version"]
    assert author("previewBundle", **key)["bundle"] == bundle


selection = dict(**key, mode="adapt", choice=dict(componentId="review", optional=["chart"]))


def grant(cookie, kind):
    user = expect(200, "account", session=cookie)[1]["accountId"]
    sql("""INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
           VALUES (gen_random_uuid(),:'u',:'kind','00000000-0000-4000-8000-000000000040',now()+interval '1 month')""",
        u=user, kind=kind)
    return user


single = dict(**key, componentId="review")
whole = dict(**key, whole=True)


def browsing():
    feed = call("/catalogue", cookie=member)
    index = next(b for b in feed["bundles"] if b["id"] == key["id"])
    assert all(not {"files", "instructions", "examples"}.intersection(c) for c in index["components"])
    for target, parts in [(single, bundle["components"][:3]), (whole, bundle["components"])]:
        listing = call("/files", target, member)
        assert [c["id"] for c in listing["bundle"]["components"]] == [c["id"] for c in parts]
        assert all("files" not in c for c in listing["bundle"]["components"])
        files = [f for c in parts for f in c["files"]]
        assert listing["files"] == [dict(path=f["path"], sha256=f["sha256"]) for f in files]
        for f in files:
            assert call("/file", dict(target=target, path=f["path"]), member) == f
        for path, body in [("/files", target), ("/file", dict(target=target, path=files[0]["path"]))]:
            call(path, body, expected=401, headers={"Origin": web})
            call(path, body, expected=403, headers={"Cookie": member})
            call(path, body, member, 403, {"Authorization":"Bearer synthetic"})
            call(path, body, member, 403, {"Origin":"https://example.org"})
            call(path, dict(body, extra=True), member, 400)
    for path in ["../secret","week/../notes.txt","week/NOTES.txt","week/chart.txt","week/agenda.txt"]:
        call("/file",dict(target=single,path=path),member,404)
    call("/files",dict(single,componentId="absent"),member,404)
    call("/file",dict(target=dict(single,componentId="absent"),path="week/notes.txt"),member,404)


def browsing_denied(code):
    call("/files",single,member,code)
    call("/file",dict(target=single,path="week/notes.txt"),member,code)


def downloads():
    call("/download", single, expected=401, headers={"Origin": web})
    call("/download", single, expected=403, headers={"Cookie": member})
    call("/download", single, member, 403, {"Authorization": "Bearer synthetic"})
    call("/download", single, member, 403, {"Origin": "https://example.org"})
    call("/download", cookie=member, expected=405)
    for invalid in [key, dict(single, whole=True), dict(whole, optional=[]), dict(single, version="latest")]:
        call("/download", invalid, member, 400)
    call("/download", dict(single, componentId="unknown"), member, 404)
    call("/download", dict(whole, version="1.3.0"), member, 409)
    for target, parts in [(single, bundle["components"][:3]), (whole, bundle["components"])]:
        with ZipFile(BytesIO(call("/download", target, member, raw=True))) as archive:
            assert archive.testzip() is None
            checksums = {}
            for line in archive.read("SHA256SUMS").decode().splitlines():
                digest, path = line.split("  ", 1)
                checksums[path] = digest
                assert sha256(archive.read(path)).hexdigest() == digest
            manifest = json.loads(archive.read("bundle.json"))
            readme = archive.read("README.txt").decode()
            if "componentId" in target:
                root_part = next(c for c in parts if c["id"] == target["componentId"])
                assert readme.startswith(root_part["title"] + " · ")
                assert readme.splitlines()[1] == root_part["purpose"]
                assert readme.index(root_part["instructions"]["setup"]) < readme.index("Обязательные зависимости")
            else:
                assert readme.startswith(bundle["title"] + " · ")
            assert manifest["version"] == target["version"] and manifest["id"] == target["id"]
            expected = {"bundle.json", "README.txt"}
            assert [c["id"] for c in manifest["components"]] == [c["id"] for c in parts]
            for item, original in zip(manifest["components"], parts):
                assert item["version"] == original["version"] and item["instructions"] == original["instructions"]
                assert item["instructions"]["setup"] in archive.read("README.txt").decode()
                for f in original["files"]:
                    name = "files/" + f["path"]
                    assert archive.read(name) == f["data"].encode() and checksums[name] == f["sha256"]
                    expected.add(name)
            assert set(checksums) == expected
            assert sorted(archive.namelist()) == sorted(expected | {"SHA256SUMS"})
    # Corrupt only this synthetic row. Even omitted parts must be verified before projecting.
    for field, value in [("path", "../out"), ("data", "Испорчено")]:
        def replace(text):
            sql("""UPDATE catalogue_library_editions SET bundle=jsonb_set(bundle,
                ARRAY['components','5','files','0',:'field'],to_jsonb(:'v'::text))
                WHERE id=:'id' AND version=:'version'""", **key, field=field, v=text)
        try:
            replace(value)
            call("/download", single, member, 409)
        finally:
            replace(bundle["components"][5]["files"][0][field])


def bookmarks():
    def current(session):
        return [r for r in call(cookie=session)["bookmarks"] if r["id"] == key["id"]]
    assert not current(member)
    for target in [whole, single, single]:
        command = dict(target, saved=True)
        assert call("/bookmark", command, member) == command
    assert current(member) == [whole, single]
    assert not current(other)
    call("/bookmark", dict(single, saved=True, componentId="unknown"), member, 404)
    call("/bookmark", dict(whole, saved=True, version="1.3.0"), member, 409)
    call("/bookmark", dict(single, saved=False), expected=403, headers={"Cookie": member})
    call("/bookmark", dict(single, saved=False), member, 403, {"Authorization": "Bearer synthetic"})
    call("/bookmark", dict(whole, saved=False), member)
    assert current(member) == [single]


def choose():
    call(expected=401)
    grant(member, "course")
    call("/download", single, member, 403)
    call("/bookmark", dict(single, saved=True), member, 403)
    call(cookie=member, expected=403)
    call("/select", selection, member, 403)
    call("/select", key, member, 403)
    browsing_denied(403)
    user = grant(member, "club")
    bundles = call(cookie=member)["bundles"]
    overview = next(item for item in bundles if item["id"] == key["id"])
    assert overview["version"] == key["version"]
    assert all("files" not in part for part in overview["components"])
    call("/select", dict(selection, version="1.3.0"), member, 409)
    call("/select", dict(selection, mode="wrong"), member, 400)
    call("/select", dict(selection, choice={"optional": ["missing"]}), member, 400)
    result = call("/select", selection, member)
    assert result["mode"] == "adapt"
    assert [c["id"] for c in result["bundle"]["components"]] == [
        c["id"] for c in bundle["components"] if c["id"] != "agenda"]
    assert all("files" not in part for part in result["bundle"]["components"])
    return user, result


def start(chosen):
    return call("/start", dict(selectionId=chosen["selectionId"]))


def approve(chosen, request, expected=200, **changes):
    body = dict(action="approve", id=request["id"], code=request["code"],
                sha256=chosen["sha256"], mode=chosen["mode"])
    return call("/request", {**body, **changes}, member, expected)


def poll(request, expected):
    return call("/receive", dict(id=request["id"], secret=request["secret"]), expected=expected)


def collection_intent():
    target = dict(**key, collectionId="reading")
    call("/select", dict(target, componentId="notes"),member,400)
    call("/select", dict(target, collectionId="unknown"),member,400)
    chosen = call("/select", target,member)
    assert chosen["collectionId"] == "reading"
    choice = dict(collectionId="reading")
    assert chosen["bundle"]["collections"] == bundle["collections"][:1]
    assert [c["id"] for c in chosen["bundle"]["components"]] == ["notes","summary","review"]
    for bad in [dict(whole=True),dict(collectionId="meeting"),dict(components=["notes"]),
                dict(components=["review"]),dict(components=["review","chart"]),dict(choice,whole=True)]:
        call("/start",dict(selectionId=chosen["selectionId"],choice=bad),expected=400)
    ticket = call("/start",dict(selectionId=chosen["selectionId"],choice=choice))
    view = call("/request",dict(action="inspect",id=ticket["id"]),member)
    assert view["choice"] == choice and view["bundle"] == chosen["bundle"]
    approve(view,ticket)
    data = call("/receive",client_request(ticket),raw=True)
    poll(ticket,409)
    with ZipFile(BytesIO(call("/download",target,member,raw=True))) as archive:
        assert data == archive.read("bundle.json")
        assert not any("agenda" in f or "chart" in f for f in archive.namelist())
    assert call("/files",target,member)["bundle"] == chosen["bundle"]
    call("/file",dict(target=target,path="week/agenda.txt"),member,404)
    call("/download",dict(target,whole=True),member,400)
    call("/download",dict(target,version="1.3.0"),member,409)
    call("/download",target,other,403)
    call("/download",target,expected=401,headers={"Origin":web})


def intents():
    direct = call("/select", dict(**key, componentId="review"), member)
    assert [c["id"] for c in direct["bundle"]["components"]] == ["notes", "summary", "review"]
    assert set(direct) == {"selectionId", "bundle", "expiresAt", "componentId"}
    request = dict(selectionId=direct["selectionId"])
    call("/start", request, expected=400)
    for choice in ({"whole": True}, {"components": ["agenda"]}, {"components": ["review", "chart"]}):
        call("/start", dict(request, choice=choice), expected=400)
    part = dict(components=["review"])
    call("/start", dict(request, choice=part))
    intent = call("/select", key, member)
    def begin(choice):
        return call("/start", dict(selectionId=intent["selectionId"], choice=choice))
    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = pool.map(begin, [part, {"whole": True}])
    def inspect(ticket):
        return call("/request", dict(action="inspect", id=ticket["id"]), member)
    view = inspect(a)
    assert a["sha256"] == view["sha256"] != b["sha256"]
    assert view["bundle"] == direct["bundle"] and view["choice"] == part
    assert len(inspect(b)["bundle"]["components"]) == 6
    call("/request", dict(action="inspect", id=a["id"]), other, 404)
    approve(view, a, 409, sha256=b["sha256"])
    approve(view, a)
    assert sha256(call("/receive", client_request(a), raw=True)).hexdigest() == a["sha256"]
    poll(a, 409)
    approve(inspect(b), b)
    sql("""UPDATE catalogue_library_requests SET choice='{"components":["review"]}' WHERE request_id=:'id'""", id=b["id"])
    poll(b, 409)
    mixed = begin({"components": ["chart", "notes"]})
    assert {c["id"] for c in inspect(mixed)["bundle"]["components"]} == {"chart", "scale", "notes"}


def real_client(chosen):
    with TemporaryDirectory() as folder:
        destination = Path(folder) / "snapshot"
        script = Path(folder) / "club-client.py"
        with urlopen(web + "/club-client.py", timeout=10) as response:
            script.write_bytes(response.read())
        with urlopen(web + "/club-client.py.sha256", timeout=10) as response:
            digest = response.read().decode().strip()
        assert script.read_bytes() == Path("apps/web/assets/club-client.py").read_bytes()
        assert sha256(script.read_bytes()).hexdigest() == digest
        with Popen([sys.executable, "-I", str(script), "--output", str(destination),
                    "--origin", web, "--selection-id=" + chosen["selectionId"], "--sha256", chosen["sha256"]],
                   stdout=PIPE, stderr=PIPE, text=True) as client:
            try:
                line = client.stdout.readline().strip()
                assert line.startswith(web + "/club-library/confirm/")
                public_id = line.split("/")[-1]
                code = client.stdout.readline().strip().split()[-1]
                view = call("/request", dict(action="inspect", id=public_id), member)
                assert view["bundle"] == chosen["bundle"] and view["mode"] == chosen["mode"]
                assert "code" not in view and "secret" not in view and view["status"] == "pending"
                assert approve(chosen, dict(id=public_id, code=code))["status"] == "approved"
                assert client.wait(timeout=15) == 0
            finally:
                if client.poll() is None:
                    client.kill()
        snapshot = (destination / "bundle.json").read_bytes()
        assert sha256(snapshot).hexdigest() == chosen["sha256"]
        assert not (destination / "files/week/agenda.txt").exists()
        parts = json.loads(snapshot)["components"]
        assert [p["id"] for p in parts] == [p["id"] for p in chosen["bundle"]["components"]]
        assert parts[0]["files"] == bundle["components"][0]["files"]
        for part in parts:
            for item in part["files"]:
                assert (destination / "files" / item["path"]).read_bytes() == item["data"].encode()


def client_request(request):
    return dict(id=request["id"], secret=request["secret"])


def restrictions(chosen):
    selected = dict(selectionId=chosen["selectionId"])
    issued = start(chosen)
    for path, body in [("/start", selected), ("/receive", client_request(issued))]:
        for headers in [{"Cookie": owner}, {"Origin": web}, {"Authorization": "Bearer synthetic"},
                        {"Sec-Fetch-Site": "same-origin"}]:
            call(path, body, expected=403, headers=headers)
        call(path, dict(body, choice=selection["choice"]), expected=400)
        call(path + "?extra=1", body, expected=405, raw=True)
    call("/author", dict(action="bundles"), expected=403, headers={"Cookie": owner})
    call("/select", selection, expected=403, headers={"Cookie": member})
    call("/request", dict(action="inspect", id=issued["id"]), expected=403, headers={"Cookie": member})
    call("/start", {"selectionId": "unknown"}, expected=404)
    poll(dict(issued, secret="a" * 43), 404)
    assert poll(issued, 202) == {"status": "pending"}
    grant(other, "club")
    for action in ["inspect", "deny", "cancel"]:
        call("/request", dict(action=action, id=issued["id"]), other, 404)
    call("/request", dict(action="approve", id=issued["id"], code=issued["code"],
                          sha256=chosen["sha256"], mode=chosen["mode"]), other, 404)
    approve(chosen, issued, 409, sha256="0" * 64)
    approve(chosen, issued, 409, mode="diagnose")
    approve(chosen, issued, 400, choice={"optional": []})
    wrong = "111111" if issued["code"] != "111111" else "000000"
    for expected in [403] * 4 + [429]:
        approve(chosen, issued, expected, code=wrong)
    approve(chosen, issued, 403)
    poll(issued, 403)
    for action, expected in [("deny", 403), ("cancel", 410)]:
        issued = start(chosen)
        if action == "cancel":
            approve(chosen, issued)
        call("/request", dict(action=action, id=issued["id"]), member)
        approve(chosen, issued, expected)
        poll(issued, expected)
    issued = start(chosen)
    sql("UPDATE catalogue_library_requests SET expires_at=now() WHERE request_id=:'id'", id=issued["id"])
    approve(chosen, issued, 410)
    poll(issued, 410)
    issued = start(chosen)
    call("/start", selected, expected=429)
    approve(chosen, issued)
    sql("UPDATE catalogue_library_requests SET expires_at=now() WHERE request_id=:'id'", id=issued["id"])
    poll(issued, 410)
    sql("UPDATE catalogue_library_selections SET expires_at=now() WHERE selection_id=:'id'", id=selected["selectionId"])
    call("/start", selected, expected=410)


def roster_withdrawal(user):
    # The same public operation backs "Это не я" and a late group join.
    basis = str(uuid4())
    server = status["project"] + "-api-1"
    output("docker","exec","-i",server,"node","--input-type=module","-",user,basis,data="""
        import {Client} from 'pg';
        import {issueRosterPlace} from './dist/apps/server/modules/access/index.js';
        const [account,id] = process.argv.slice(2);
        const db = new Client();
        await db.connect();
        await db.query('BEGIN');
        await issueRosterPlace(db.query.bind(db),account,id,[]);
        await db.query('COMMIT');
        await db.end();
    """)
    result = output("docker","exec","-i",server,"node","--input-type=module","-",user,basis,data="""
        import {Client} from 'pg';
        import {withdrawRosterPlace} from './dist/apps/server/modules/access/index.js';
        const [account,id] = process.argv.slice(2);
        const db = new Client(), reader = new Client();
        await db.connect();
        await reader.connect();
        await db.query('BEGIN');
        await withdrawRosterPlace(db.query.bind(db),id);
        console.log((await reader.query('SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,40)) AS locked',[account])).rows[0].locked);
        await db.query('COMMIT');
        await db.end();
        await reader.end();
    """)
    assert result == "false", "A library read entered during roster withdrawal"
    assert sql("SELECT revoked_at IS NOT NULL FROM access_purchase_rights WHERE purchase_id=:'id'",id=basis)=="t"


def expires_during_read(user):
    ticket = start(call("/select", selection, member))
    for path, body in [("/select", selection), ("/catalogue", None),
                       ("/request", dict(action="inspect",id=ticket["id"]))]:
        expire_while_loading(user, lambda: call(path, body, member, 403))
        grant(member,"club")
    poll(ticket,403)


def concurrent_inspection(chosen):
    # A running client and an open confirmation in a second tab only read membership.
    a, b = start(chosen), start(chosen)
    sync = Barrier(2)

    def inspect():
        sync.wait(timeout=10)
        return call("/request", dict(action="inspect", id=a["id"]), member)["status"]

    def receive_pending():
        sync.wait(timeout=10)
        return poll(b, 202)["status"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        for _ in range(6):
            view, client = pool.submit(inspect), pool.submit(receive_pending)
            assert view.result() == client.result() == "pending"


def redemption():
    chosen = call("/select", selection, member)
    issued = start(chosen)
    approve(chosen, issued)
    approve(chosen, issued, 409)
    def receive(_):
        return call("/receive", client_request(issued), expected=(200, 409), raw=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(receive, range(2)))
    assert sum(sha256(data).hexdigest() == chosen["sha256"] for data in replies) == 1
    poll(issued, 409)
    call("/request", dict(action="cancel", id=issued["id"]), member, 409)
    issued = start(chosen)
    approve(chosen, issued)
    sql("UPDATE catalogue_library_selections SET choice='{\"optional\":[]}' WHERE selection_id=:'id'",
        id=chosen["selectionId"])
    poll(issued, 409)


def revoke(user):
    chosen = call("/select", selection, member)
    issued, pending = start(chosen), start(chosen)
    approve(chosen, issued)
    intent = call("/select", key, member)
    start_args = dict(selectionId=intent["selectionId"], choice={"components": ["review"]})
    part = call("/start", start_args)
    view = call("/request", dict(action="inspect", id=part["id"]), member)
    approve(view, part)
    author("publishBundle", id=key["id"], version="1.3.0", expectedRevision=4)
    call("/download", whole, member, 409)
    browsing_denied(409)
    poll(issued, 409)
    approve(chosen, pending, 409)
    author("publishBundle", **key, expectedRevision=5)
    call("/start", start_args, expected=409)
    poll(part, 409)
    poll(issued, 409)
    chosen = call("/select", selection, member)
    issued, pending = start(chosen), start(chosen)
    approve(chosen, issued)
    intent = call("/select", key, member)
    part = call("/start", dict(selectionId=intent["selectionId"], choice={"components":["review"]}))
    approve(call("/request", dict(action="inspect", id=part["id"]), member), part)
    # Interleave a redemption with an uncommitted revocation on the shared membership lock.
    with ThreadPoolExecutor(max_workers=2) as pool, Popen(["docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                "-U", "platform", "-v", "u=" + user], stdin=PIPE, stdout=PIPE, text=True) as db_session:
        db_session.stdin.write("""BEGIN;
            SELECT pg_advisory_xact_lock(hashtextextended(:'u',40));
            UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club';
            SELECT 'locked';
        """)
        db_session.stdin.flush()
        assert db_session.stdout.readline().strip() == ""
        assert db_session.stdout.readline().strip() == "locked"
        delivery = pool.submit(poll,issued,403)
        download = pool.submit(call,"/download",single,member,403)
        deadline = time.monotonic()+5
        while int(sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted")) < 2:
            assert not delivery.done() and not download.done() and time.monotonic()<deadline
            time.sleep(.04)
        db_session.stdin.write("COMMIT;\n")
        db_session.stdin.close()
        assert db_session.wait(timeout=10) == 0
        delivery.result()
        download.result()
    poll(issued, 403)
    poll(part, 403)
    approve(chosen, pending, 403)
    call(cookie=member, expected=403)
    call("/download", whole, member, 403)
    browsing_denied(403)
    call("/bookmark", dict(single, saved=True), member, 403)
    grant(member, "club")
    poll(issued, 403)
    poll(part, 403)

def overview_release():
    revised = dict(single, version="1.5.0")
    author("publishBundle", id=key["id"], version="1.5.0", expectedRevision=6)
    feed = call(cookie=member)
    assert revised in feed["bookmarks"] and single not in feed["bookmarks"]
    view = next(b for b in feed["bundles"] if b["id"] == key["id"])
    assert view["components"][0]["overview"] == summary
    intent = call("/select", revised, member)
    assert intent["bundle"]["components"][0]["overview"] == summary
    with ZipFile(BytesIO(call("/download", revised, member, raw=True))) as archive:
        assert json.loads(archive.read("bundle.json"))["components"][0]["overview"] == summary
    author("hideBundle", id=key["id"], version="1.5.0", expectedRevision=7)
    assert revised not in call(cookie=member)["bookmarks"]
    call("/download", revised, member, 409)
    call("/bookmark", dict(revised, saved=True), member, 409)


def resource_overview():
    path = "courses/resources"
    card = dict(title="План", type="Шаблон", topics=["Обучение"], example="Пример",
                description="Начало работы", overview=summary)
    command = dict(action="saveResource", draft=card)
    expect(403, path, command, member)
    saved = expect(200, path, command, owner)[1]
    resource = saved["id"]
    assert saved["draft"] == card and not saved["published"]
    def change(action, version):
        return expect(200, path, dict(action=action, id=resource, version=version), owner)[1]
    public = change("publishResource", saved["version"])
    assert public["published"] == card
    legacy = dict(card)
    legacy.pop("overview")
    stored = sql("""SELECT jsonb_build_array(draft,published) FROM catalogue_resources
                    WHERE id=:'id'""", id=resource)
    assert json.loads(stored) == [legacy, legacy]
    assert dict(card, id=resource, saved=False) in expect(200,path,session=member)[1]["resources"]
    edited = dict(card, overview=dict(summary, summary="Обновление"))
    saved = expect(200, path, dict(command, current=dict(id=resource, version=public["version"]),draft=edited), owner)[1]
    assert saved["draft"] == edited and saved["published"] == card
    assert saved in expect(200, path, dict(action="resources"), owner)[1]["resources"]
    def update(current, **fields):
        current = dict(id=resource, version=current["version"])
        return expect(200, path, dict(action="saveResource", current=current, draft=legacy, **fields), owner)[1]
    saved = update(saved)  # A legacy editor does not know the overview field.
    assert saved["draft"] == edited and saved["published"] == card
    cleared = update(saved, clearOverview=True)
    assert cleared["draft"] == legacy and cleared["published"] == card
    public = change("publishResource", cleared["version"])
    assert public["published"] == legacy
    current = dict(id=resource, version=public["version"])
    saved = expect(200, path, dict(command, current=current), owner)[1]
    public = change("publishResource", saved["version"])
    # Simulate the previous writer on this card during rollback.
    sql("""UPDATE catalogue_resources SET draft=draft||'{"title":"Правка"}',version=version+1
           WHERE id=:'id'""", id=resource)
    updated = change("publishResource", public["version"] + 1)
    assert updated["published"] == dict(legacy, title="Правка")
    assert change("hideResource", updated["version"])["published"] is None


def tools_section():
    """The showcase: its own column, pictures, Home, kept addresses and a refusal on personal data."""
    edition = json.loads(Path("tests/fixtures/tools-edition.json").read_text())
    edition["id"] = "case-tools-" + uuid4().hex[:24]
    mine = dict(id=edition["id"], version=edition["version"])
    page = edition["showcase"]["retired"][0]["id"]
    former = {name: value for name, value in deepcopy(edition).items() if name != "showcase"}
    former["version"] = "1.0.0"
    gone = dict(deepcopy(former["components"][-1]), id=page)
    gone["files"][0]["path"] = "templates/former.md"
    former["components"].append(gone)
    former["optional"].append(page)
    old = dict(id=mine["id"], version="1.0.0")
    author("uploadBundle", bundle=former)
    author("publishBundle", **old, expectedRevision=0)
    call("/bookmark", dict(old, componentId=page, saved=True), member)
    call("/bookmark", dict(old, whole=True, saved=True), member)

    secret = "@".join(["ivanov", "mail.ru"])
    leak = deepcopy(edition)
    leak["showcase"]["entries"][0]["lead"] += " " + secret
    refused = call("/author", dict(action="uploadBundle", bundle=leak), owner, 400, raw=True).decode()
    assert secret not in refused
    assert json.loads(refused)["error"] == "personal_data"
    assert json.loads(refused)["places"][0]["place"] == "showcase.entries[week].lead, строка 1", refused

    author("uploadBundle", bundle=edition)
    author("uploadBundle", 409, bundle=edition)
    changed = deepcopy(edition)
    changed["showcase"]["entries"][0]["lead"] += " Правка."
    author("uploadBundle", 409, bundle=changed)
    author("publishBundle", **mine, expectedRevision=1)
    assert author("previewBundle", **mine)["bundle"] == edition
    # The previous release reads the same strict bundle, the new field lives beside it.
    assert sql("""SELECT (bundle ? 'showcase')::text||','||(showcase->'entries' IS NOT NULL)::text
                  FROM catalogue_library_editions WHERE id=:'id' AND version=:'version'""", **mine) == "false,true"

    def listed(session):
        feed = call("/catalogue", cookie=session)
        return next(b for b in feed["bundles"] if b["id"] == mine["id"]), [
            m for m in feed["bookmarks"] if m["id"] == mine["id"]]
    shown, marks = listed(member)
    assert [e["id"] for e in shown["showcase"]["entries"]] == [e["id"] for e in edition["showcase"]["entries"]]
    assert all("data" not in image for image in shown["showcase"]["images"])
    # Nothing that was saved disappears: the whole edition and the page that explains its absence.
    assert marks == [dict(mine, whole=True), dict(mine, componentId=page)], marks
    call("/file", dict(target=dict(mine, componentId=page), path="templates/former.md"), member, 404)
    call("/download", dict(mine, componentId=page), member, 404)
    call("/bookmark", dict(mine, componentId=page, saved=True), member, 404)
    for command in [dict(componentId=page), dict(componentId="week")]:
        call("/bookmark", dict(mine, **command, saved=False), member)
    assert listed(member)[1] == []

    image = edition["showcase"]["images"][0]
    path = f"/image/{mine['id']}/{mine['version']}/"
    assert call(path + image["id"], cookie=member, raw=True) == b64decode(image["data"])
    call(path + "missing", cookie=member, expected=404)
    call(path.replace("2.0.0", "1.0.0") + image["id"], cookie=member, expected=409)
    home = [t["id"] for t in call("/featured", cookie=member)["tools"] if t["bundleId"] == mine["id"]]
    assert home == edition["showcase"]["featured"]["home"][:len(home)] and home, home

    def archive(target, session=member):
        with ZipFile(BytesIO(call("/download", dict(mine, **target), session, raw=True))) as packed:
            return json.loads(packed.read("bundle.json"))
    complete = archive(dict(whole=True))
    assert complete == {name: value for name, value in edition.items() if name != "showcase"}
    # A contextual file still has its own delivery and remains in its system part.
    example = archive(dict(componentId="agenda-file"))
    assert [c["id"] for c in example["components"]] == ["agenda-file"]
    notes = archive(dict(collectionId="notes"))
    assert "agenda-file" in [c["id"] for c in notes["components"]]
    part = archive(dict(components=["week", "spelling"]))
    assert [c["id"] for c in part["components"]] == ["week", "start-here", "spelling"]
    call("/download", dict(mine, components=["week", "missing"]), member, 404)

    # The author reads without a subscription. A course or an ended term opens nothing.
    if email is None:
        assert listed(owner)[0]["id"] == mine["id"]
        assert archive(dict(components=["spelling"]), owner)["components"][0]["id"] == "spelling"
        call("/featured", cookie=owner)
        call("/select", dict(**mine, mode="adapt", choice=dict(componentId="spelling", optional=[])), owner, 403)
    _, learner = account()
    grant(learner, "course")
    target = dict(mine, componentId="spelling")
    for session, code in [(learner, 403), (None, 401)]:
        origin = {} if session else {"Origin": web}
        for name in ["/catalogue", "/featured", path + image["id"]]:
            call(name, cookie=session, expected=code)
        for name, body in [("/file", dict(target=target, path="guides/spelling.md")), ("/download", target),
                           ("/files", target), ("/bookmark", dict(target, saved=True))]:
            call(name, body, session, code, origin)
    author("hideBundle", **mine, expectedRevision=2)


if email: output(*role, "grant", data=email)
try:
    upload_limit()
    editions()
    user, chosen = choose()
    roster_withdrawal(user)
    with hold_lock(f"DO $$ BEGIN PERFORM pg_advisory_xact_lock_shared(hashtextextended('{user}',40)); END $$"):
        call("/select", selection, member)
    expires_during_read(user)
    # Back up selection creation at the quota write. Other readers must still proceed.
    running = start(call("/select",selection,member))
    with ThreadPoolExecutor(max_workers=2) as pool:
        with hold_lock("LOCK TABLE catalogue_library_selections IN SHARE MODE"):
            writes = [pool.submit(call,"/select",selection,member) for _ in range(2)]
            deadline = time.monotonic()+5
            while sql("""SELECT count(*) FROM pg_locks WHERE relation='catalogue_library_selections'::regclass
                         AND NOT granted""") == "0":
                assert time.monotonic()<deadline
                time.sleep(.04)
            poll(running,202)
            call("/download",single,member,raw=True)
            call("/files",single,member)
        assert len({write.result()["selectionId"] for write in writes}) == 2
    browsing()
    downloads()
    collection_intent()
    restrictions(call("/select", selection, member))
    bookmarks()
    intents()
    redemption()
    concurrent_inspection(chosen)
    real_client(chosen)
    revoke(user)
    overview_release()
    tools_section()
    resource_overview()
finally:
    if email: output(*role, "revoke", data=email)
print(json.dumps(dict(revision=revision, passed=True)))
