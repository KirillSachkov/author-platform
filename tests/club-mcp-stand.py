"""Device approval on an owned synthetic stand. Never print tokens or request bodies."""
import json
from concurrent.futures import ThreadPoolExecutor
from stand_lock import hold_lock
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from cabinet_fixture import web, account, expect, sql, revision

root = "courses/club-library"


def manage(action, cookie, status=200, **args):
    return expect(status, root + "/mcp/manage", dict(action=action, **args), cookie)[1]


def device(path, body, status=200, token=None, extra=None, prefix="/mcp"):
    headers = {"Content-Type": "application/json", **(extra or {})}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(web + "/api/v1/" + root + prefix + path, headers=headers,
                  data=json.dumps(body).encode())
    try:
        response = urlopen(req, timeout=12)
    except HTTPError as error:
        response = error
    with response:
        if isinstance(status, tuple):
            assert response.status in status, (path, response.status)
            return response.status
        assert response.status == status, (path, response.status, status)
        assert "no-store" in response.headers["Cache-Control"]
        return json.load(response)


manage("create", None, 401)
_, member = account()
_, other = account()
uid = expect(200, "account", session=member)[1]["accountId"]


def grant(kind):
    sql("""INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
           VALUES (gen_random_uuid(),:'u',:'kind',gen_random_uuid(),now()+interval '1 month')""",
        u=uid, kind=kind)


grant("course")
manage("create", member, 403)
grant("club")
search = dict(action="search", query="")
device("/read", search, 401)
device("/device", {"id": "missing"}, 403, extra={"Cookie": member})
device("/device", {"id": "missing"}, 403, extra={"Origin": web})


def begin():
    request = manage("create", member)
    assert set(request) == {"id", "expiresAt"}
    challenge = device("/device", {"id": request["id"]})
    return dict(id=request["id"], code=challenge["code"]), {"deviceCode": challenge["deviceCode"]}


approval, poll = begin()
device("/device", {"id": approval["id"]}, 409)
manage("approve", other, 404, **approval)
manage("revoke", other, 404, id=approval["id"])
device("/token", poll, 202)
wrong = "000000" if approval["code"] != "000000" else "111111"
for status in [403] * 4 + [429]:
    manage("approve", member, status, id=approval["id"], code=wrong)
device("/token", poll, 401)
approval, poll = begin()
manage("revoke", member, id=approval["id"])
device("/token", poll, 401)


def connect():
    approval, poll = begin()
    manage("approve", member, **approval)
    manage("approve", member, 409, **approval)
    token = device("/token", poll)["accessToken"]
    device("/token", poll, 401)
    listing = manage("list", member)
    assert token not in json.dumps(listing)
    assert any(row["id"] == approval["id"] and row["status"] == "active" for row in listing["connections"])
    return approval["id"], token


key, token = connect()
device("/read", search, token=token)
for args in (dict(choice={"whole": True}), dict(filesApproved=True, choice={"optional": []})):
    device("/read", dict(action="get", id="weekly", version="1.0.0", **args), 400, token)
device("/read", dict(action="publishBundle"), 400, token)
device("/read", search, 403, token, {"Cookie": member})
device("/manage", dict(action="list"), 403, token, {"Cookie": member, "Origin": web})
device("/receive", dict(id=key, secret=token), 403, token, prefix="")
device("/author", dict(action="bundles"), 403, token, {"Origin": web, "Cookie": member}, prefix="")
_, remaining = connect()
manage("revoke", member, id=key)
device("/read", search, 401, token)
device("/read", search, token=remaining)
token = remaining
device("/revoke", {}, token=token)
device("/read", search, 401, token)
key, token = connect()
sql("UPDATE catalogue_library_connections SET expires_at=now() WHERE id=:'id'", id=key)
device("/read", search, 401, token)
key, token = connect()
_, idle = connect()
pending, exchange = begin()
manage("approve",member,**pending)
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club'",u=uid)
device("/read", search, 403, token)
grant("club")
device("/read", search, 401, token)
device("/read", search, 401, idle)
device("/token", exchange, 401)

# Neither reader may wait on a connection held by the other.
tokens = [connect()[1], connect()[1]]
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club'",u=uid)
with ThreadPoolExecutor(max_workers=2) as pool:
    with hold_lock(f"DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('{uid}',40)); END $$"):
        waiting = [pool.submit(device, "/read", search, (401,403), token) for token in tokens]
        deadline = time.monotonic()+5
        while int(sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted")) < 2:
            assert not any(f.done() for f in waiting) and time.monotonic() < deadline
            time.sleep(.04)
    assert sorted(f.result() for f in waiting) == [401,403]
grant("club")
for previous in tokens:
    device("/read", search, 401, previous)
# Even a list-only visit during a gap must terminate every old grant.
_, first = connect()
_, second = connect()
approved, exchange = begin()
manage("approve",member,**approved)
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club'",u=uid)
assert not manage("list", member)["active"]
grant("club")
for previous in (first, second):
    device("/read",search,401,previous)
device("/token",exchange,401)
assert not manage("list",member)["connections"]
print(json.dumps(dict(revision=revision, passed=True)))
