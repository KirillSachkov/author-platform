"""One private Telegram identity leads to one buyer, even with two browsers."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
from uuid import uuid4
from urllib.request import Request, urlopen
from cabinet_fixture import output, publish_test_offer, status
from identity_fixture import (account, api, begin, cookie, decide, expect, other, prefix,
                              revision, sql, start, update, user, web)

attempts = []
for _ in range(2):
    proof, token = begin("login")
    assert start(user, token)["purpose"] == "login"
    expect(409, prefix + "complete", proof)
    assert start(other, token)["kind"] == "message"
    decide(other, proof)
    assert expect(200, prefix + "status", proof)[1]["state"] == "pending"
    decide(user, proof)
    assert expect(200, prefix + "status", proof)[1]["state"] == "approved"
    attempts.append(proof)

assert sql("SELECT count(*) FROM identity.telegram_link WHERE telegram_id=:'id'", id=user) == "0"
foreign = dict(attempts[0], browserSecret=attempts[1]["browserSecret"])
expect(403, prefix + "complete", foreign)
with ThreadPoolExecutor(2) as pool:
    results = list(pool.map(lambda p: api(prefix + "complete", p), attempts))
assert [r[0] for r in results] == [200, 200]
sessions = [cookie(headers) for _, headers, _ in results]
buyers = [expect(200, "account", session=s)[1] for s in sessions]
assert buyers[0] == buyers[1]
buyer = buyers[0]
assert buyer["email"] is None and buyer["role"] == "buyer"
assert sql("""SELECT count(*) FROM identity."user" u JOIN identity.telegram_link l ON u.id=l.account_id
              WHERE u.id=:'id' AND u.email IS NULL AND NOT u."emailVerified"
              AND l.bot='controlled' AND l.telegram_id=:'tg'""", id=buyer["accountId"], tg=user) == "1"
expect(403, "author", session=sessions[0])
expect(409, prefix + "complete", attempts[0])
returning, token = begin("login")
start(user, token)
decide(user, returning)
session = cookie(expect(200, prefix + "complete", returning)[0])
assert expect(200, "account", session=session)[1] == buyer

assert expect(200, "courses/cabinet", session=session)[1]["email"] is None
expect(409, prefix + "begin", {"purpose":"login"}, session)
before = sql("SELECT count(*) FROM identity.telegram_attempt WHERE purpose='link'")
expect(409, prefix + "begin", {"purpose":"link"}, session)
assert sql("SELECT count(*) FROM identity.telegram_attempt WHERE purpose='link'") == before
address, independent = account()
expect(409, "auth/sign-in", {"email":address,"code":"000000"}, independent)
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=address)
try:
    offer = publish_test_offer(dict(title="Тестовый курс", amount=100, parts=[
        dict(kind="course", id=str(uuid4()), title="Курс", days=None)]), independent)
    order = str(uuid4())
    _, problem = expect(400, "commerce/orders", dict(id=order, offer=offer["id"]), session)
    assert problem["error"] == "receipt_contact_required"
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=order) == "0"
finally:
    output(*role, "revoke", data=address)
link, token = begin("link", independent)
start(other+1, token)
decide(other+1, link)
expect(200, prefix + "complete", link, independent)
linked, token = begin("login")
start(other+1, token)
update(other+1, "approve:" + linked["attemptId"], True, name={"first_name": "Ася", "username": "demo_reader"})
reopened = cookie(expect(200, prefix + "complete", linked)[0])
assert expect(200, "account", session=reopened)[1] == expect(200, "account", session=independent)[1]
# The public link API still returns just the ID, even when the profile has a nickname.
assert expect(200, prefix + "link", session=reopened)[1] == {"telegramId": str(other+1)}
# Both browsers open the same profile. Only the Telegram sign-in should use the nickname.
def profile(session):
    with urlopen(Request(web + "/account", headers={"Cookie": session}), timeout=10) as page:
        return page.read().decode()

output(*role, "grant", data=address)
try:
    for browser, name, initial in [(reopened, "@demo_reader", "D"), (independent, address.split("@")[0], "R")]:
        page = profile(browser)
        assert f"<strong>{name}</strong>" in page
        assert re.search(r'class="pava[^"]*"[^>]*>' + initial + '<', page)
        assert f'id="account-email">{address}</span>' in page
finally:
    output(*role, "revoke", data=address)
expect(409, "auth/sign-in", {"email":address,"code":"000000"}, session)
pending, token = begin("login")
start(user, token)
decide(user, pending)
headers, problem = expect(409, prefix + "complete", pending, independent)
assert not headers.get("Set-Cookie") and problem["error"] == "active_session"
assert expect(200, "account", session=independent)[1]["accountId"] != buyer["accountId"]
expect(200, prefix + "cancel", pending)
expect(409, prefix + "complete", pending)

# The Telegram identity became linked to a different cabinet after approval.
stale, token = begin("login")
start(other+2, token)
decide(other+2, stale)
_, owner = account()
claim, token = begin("link", owner)
start(other+2, token)
decide(other+2, claim)
expect(200, prefix + "complete", claim, owner)
expect(409, prefix + "complete", stale)
assert expect(200, prefix + "status", stale)[1]["state"] == "conflict"
expect(409, prefix + "complete", stale)

for outcome in ("cancelled", "expired"):
    proof, token = begin("login")
    assert start(other,token)["purpose"] == "login"
    if outcome == "cancelled":
        decide(other, proof, "deny")
    else:
        sql("UPDATE identity.telegram_attempt SET expires=now() WHERE id=:'id'", id=proof["attemptId"])
    decide(other, proof)
    assert expect(200, prefix + "status", proof)[1]["state"] == outcome
    expect(409, prefix + "complete", proof)
assert sql("SELECT count(*) FROM identity.telegram_link WHERE telegram_id=:'id'", id=other) == "0"

# Somebody else began this request and talked the holder of the chat into confirming it.
stolen, token = begin("login", agent="Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0 Safari/537.36")
assert start(other+1, token)["device"] == "Chrome, Windows"
reply = decide(other+1, stolen)
assert reply["revoke"] == stolen["attemptId"] and reply["device"] == "Chrome, Windows"
stranger = cookie(expect(200, prefix + "complete", stolen)[0])
owner_id = expect(200, "account", session=stranger)[1]["accountId"]
agent = """INSERT INTO delegation_profiles(account_id,installation,environment,fingerprint,permissions,created_at)
           VALUES(:'id',gen_random_uuid(),'test',encode(sha256(:'mark'::bytea),'hex'),'{read}',now()+:'shift'::interval)"""
sql(agent, id=owner_id, mark="old" + owner_id, shift="-1 hour")
sql(agent, id=owner_id, mark="new" + owner_id, shift="0")
decide(other, stolen, "revoke")
expect(200, "account", session=stranger)
decide(other+1, stolen, "revoke")
for opened in (stranger, independent, reopened):
    expect(401, "account", session=opened)
assert sql("SELECT count(*) FILTER (WHERE revoked_at IS NULL), count(*) FROM delegation_profiles WHERE account_id=:'id'",
           id=owner_id) == "1|2"
assert sql("SELECT count(*) FROM identity.telegram_link WHERE account_id=:'id'", id=owner_id) == "1"
returned, token = begin("login")
start(other+1, token)
decide(other+1, returned)
session = cookie(expect(200, prefix + "complete", returned)[0])
# The button works once, so an old message cannot close a later session.
assert "не действует" in decide(other+1, stolen, "revoke")["text"]
expect(200, "account", session=session)

# The stranger holds two approvals and has used one. Taking back the other closes both.
used, held = [begin("login") for _ in range(2)]
for proof, token in (used, held):
    start(other+1, token)
    decide(other+1, proof)
stranger = cookie(expect(200, prefix + "complete", used[0])[0])
decide(other+1, held[0], "revoke")
expect(401, "account", session=stranger)
expect(409, prefix + "complete", held[0])
used, held = [begin("login") for _ in range(2)]
for proof, token in (used, held):
    start(other+1, token)
    decide(other+1, proof)
stranger = cookie(expect(200, prefix + "complete", used[0])[0])
decide(other+1, used[0], "revoke")
expect(401, "account", session=stranger)
expect(409, prefix + "complete", held[0])

# A link opened in somebody's Telegram ties it to a cabinet that is not theirs.
_, foreign = account()
tied, token = begin("link", foreign)
start(other+3, token)
decide(other+3, tied)
expect(200, prefix + "complete", tied, foreign)
assert "отвязан" in decide(other+3, tied, "revoke")["text"]
expect(401, "account", session=foreign)
assert sql("SELECT count(*) FROM identity.telegram_link WHERE telegram_id=:'id'", id=other+3) == "0"
assert sql("SELECT count(*) FROM identity.membership_reconciliation WHERE previous_telegram=:'id'", id=other+3) == "1"

print(json.dumps({"revision": revision, "provider": "controlled", "database": "PostgreSQL",
                  "parallelSignIns": 2, "accounts": 1, "email": None,
                  "ordersWithoutContact": 0, "activeSession": "preserved", "deniedOrExpiredCreated": 0,
                  "returning": True, "author": 403, "otherBrowser": 403, "replay": 409}))
