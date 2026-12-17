"""One private Telegram identity leads to one buyer, even with two browsers."""
from concurrent.futures import ThreadPoolExecutor
import json
from identity_fixture import (api, begin, cookie, decide, expect, other, prefix,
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
expect(409, prefix + "complete", attempts[0])
returning, token = begin("login")
start(user, token)
decide(user, returning)
session = cookie(expect(200, prefix + "complete", returning)[0])
assert expect(200, "account", session=session)[1] == buyer

print(json.dumps({"revision": revision, "provider": "controlled", "database": "PostgreSQL",
                  "parallelSignIns": 2, "accounts": 1, "email": None,
                  "returning": True, "author": 403, "otherBrowser": 403, "replay": 409}))
