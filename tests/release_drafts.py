"""Check that an owner draft and its file survive release updates and restores."""
from http.client import HTTPConnection, HTTPSConnection
from http.cookies import SimpleCookie
from urllib.parse import urlsplit
from uuid import uuid4
import base64
import json
import ssl
import subprocess


def inspect_drafts(status, probe):
    origin = status["url"]
    url = urlsplit(origin)
    assert url.hostname == "127.0.0.1" and status["owned"] and status["mailMode"] == "local"
    container = status["project"] + "-api-1"

    def command(*args, data=None):
        return subprocess.check_output(args, input=data, text=True).strip()

    def request(path, cookie="", data=None):
        conn = (HTTPSConnection(url.hostname, url.port, context=ssl.create_default_context(cafile=status["certificate"]), timeout=70)
                if url.scheme == "https" else HTTPConnection(url.hostname, url.port, timeout=70))
        try:
            headers = {"Cookie": cookie, "Origin": origin, "Content-Type": "application/json"}
            conn.request("GET" if data is None else "POST", path, json.dumps(data) if data is not None else None, headers)
            res = conn.getresponse()
            jar = SimpleCookie()
            for name, value in res.getheaders():
                if name.lower() == "set-cookie":
                    jar.load(value)
            return res.status, res.read().decode(), "; ".join(k + "=" + v.value for k, v in jar.items())
        finally:
            conn.close()

    def login(email):
        assert request("/api/v1/auth/request-code", data={"email": email})[0] == 200
        code = command("docker", "exec", "-i", container, "node", "--input-type=module", "-", email, data="""
const email=process.argv[2]; const url='http://mailpit:8025/api/v1/';
for(let n=0;n<40;n++){
 const box=await(await fetch(url+'messages')).json(), mail=box.messages.find(m=>m.To.some(to=>to.Address===email));
 if(mail){const {Text}=await(await fetch(url+'message/'+mail.ID)).json();console.log(Text.match(/\\b\\d{6}\\b/)[0]);break;}
 await new Promise(resolve=>setTimeout(resolve,150));
}""")
        result, _, cookie = request("/api/v1/auth/sign-in", data={"email": email, "code": code})
        assert result == 200 and cookie
        return cookie

    email = probe.get("email") or "draft-owner-" + uuid4().hex + "@example.test"
    owner = login(email)
    learner = login("draft-learner-" + uuid4().hex + "@example.test")
    role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
    command(*role, "grant", data=email)
    try:
        def material(action, **fields):
            code, payload, _ = request("/api/v1/materials", owner, dict(action=action, **fields))
            assert code == 200, (action, code)
            return json.loads(payload)
        title, content = "Проба сохранения", "Synthetic workbook 111"
        if not probe:
            mid = material("create", title=title)["id"]
            asset = material("upload", materialId=mid, mime="application/octet-stream",
                             data=base64.b64encode(content.encode()).decode())["assetId"]
            material("append", materialId=mid, body=dict(kind="file", text="workbook.txt", assetId=asset))
            probe.update(mid=mid, asset=asset, email=email)
        mid, asset = probe["mid"], probe["asset"]
        draft = material("read", materialId=mid)["draft"]
        assert draft["title"] == title and draft["blocks"][0]["body"]["assetId"] == asset
        path = f"/api/v1/materials/{mid}/assets/{asset}"
        code, page, _ = request("/author/materials/" + mid, owner)
        assert code == 200 and path in page and "workbook.txt" in page
        assert request(path, owner)[:2] == (200, content)
        assert request(path, learner)[0] == 403
    finally:
        command(*role, "revoke", data=email)
