"""One private Telegram identity leads to one buyer, even with two browsers."""
from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4
from cabinet_fixture import output, publish_test_offer, status
from identity_fixture import (account, api, begin, cookie, decide, expect, other, prefix,
                              revision, sql, start, user)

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
assert not expect(200, "workshop", {"action": "list"}, sessions[0])[1]["canEmailBackup"]
_, backup = expect(403, "workshop", {"action": "wait", "emailBackup": True}, sessions[0])
assert backup["error"] == "verified_email_required"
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
decide(other+1, linked)
reopened = cookie(expect(200, prefix + "complete", linked)[0])
assert expect(200, "account", session=reopened)[1] == expect(200, "account", session=independent)[1]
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

print(json.dumps({"revision": revision, "provider": "controlled", "database": "PostgreSQL",
                  "parallelSignIns": 2, "accounts": 1, "email": None,
                  "ordersWithoutContact": 0, "activeSession": "preserved", "deniedOrExpiredCreated": 0,
                  "returning": True, "author": 403, "otherBrowser": 403, "replay": 409}))
