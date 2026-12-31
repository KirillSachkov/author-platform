"""Synthetic club library via the public web proxy. Never log codes, sessions or payloads."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, output, revision, status, web

root = "courses/club-library"
email, owner = account()
_, member = account()
_, other = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
bundle = json.loads(Path("tests/fixtures/club-library.json").read_text())
bundle["id"] = "case-" + uuid4().hex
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


output(*role, "grant", data=email)
try:
    editions()
finally:
    output(*role, "revoke", data=email)
print(json.dumps(dict(revision=revision, passed=True)))
