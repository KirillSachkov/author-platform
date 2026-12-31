"""Synthetic club library via the public web proxy. Never log codes, sessions or payloads."""
from copy import deepcopy
from hashlib import sha256
import json
import sys
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, sql, output, revision, status, web

root = "courses/club-library"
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
        assert response.status == expected, (path, response.status, expected)
        assert "no-store" in response.headers["Cache-Control"]
        data = response.read()
        return data if raw else json.loads(data)


def author(action, expected=200, **fields):
    return call("/author", dict(action=action, **fields), owner, expected)


def editions():
    call("/author", {"action": "bundles"}, member, 403)
    damaged = deepcopy(bundle)
    damaged["components"][0]["files"][0]["data"] += "!"
    author("uploadBundle", 400, bundle=damaged)
    saved = author("uploadBundle", bundle=bundle)
    assert saved["active"] is None and saved["revision"] == 0
    assert author("previewBundle", **key)["bundle"] == bundle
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


def choose():
    call(expected=401)
    grant(member, "course")
    call(cookie=member, expected=403)
    call("/select", selection, member, 403)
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


def real_client(chosen):
    with TemporaryDirectory() as folder:
        destination = Path(folder) / "snapshot"
        with Popen([sys.executable, "-I", "apps/web/assets/club-client.py", "--output", str(destination),
                    "--origin", web, "--selection-id", chosen["selectionId"], "--sha256", chosen["sha256"]],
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
        for part in json.loads(snapshot)["components"]:
            for item in part["files"]:
                assert (destination / "files" / item["path"]).read_bytes() == item["data"].encode()


output(*role, "grant", data=email)
try:
    editions()
    user, chosen = choose()
    real_client(chosen)
finally:
    output(*role, "revoke", data=email)
print(json.dumps(dict(revision=revision, passed=True)))
