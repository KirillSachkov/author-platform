"""Verify ordinary Telegram linking and sign-in on an owned stand."""
from concurrent.futures import ThreadPoolExecutor
import json
import subprocess
from identity_fixture import (account, api, begin, bot, cookie, decide, expect, other, output, prefix, revision, sql, start, status, update, updates, user, web)

welcome = update(user, "/start")
assert welcome["method"] == "sendMessage" and welcome["accountUrl"] == web + "/account"
assert "Войти через Telegram" in welcome["text"] and "подтверди вход здесь" in welcome["text"] and welcome["platform"]
refusal = next(updates)
assert update(other, "/start", update_id=refusal, delivery="rejected")["outcome"] == "rejected"
assert sql("SELECT outcome FROM identity.telegram_receipt WHERE bot='controlled' AND update_id=:'n';", n=refusal) == "rejected"
expect(401, "author")
expect(401, prefix + "begin", {"purpose":"link"})
email, first = account()
_, second = account()
identity = expect(200,"account",session=first)[1]
proof, token = begin("link", first)
assert start(user, token)["kind"] == "prompt"
expect(409, prefix+"complete", proof, first)
decide(other, proof)
assert expect(200,prefix+"status",proof,first)[1]["state"] == "pending"
receipt = next(updates)
# The core accepted this update but the controlled sender could not deliver its response.
try:
    update(user,"approve:"+proof["attemptId"],True,receipt,"unavailable")
except subprocess.CalledProcessError:
    pass
else:
    raise AssertionError("Temporary delivery rejection missing")
assert expect(200,prefix+"status",proof,first)[1]["state"] == "approved"
output("docker","restart",bot)
assert decide(user, proof, update_id=receipt)["kind"] == "message"
output("docker","restart",bot)
assert decide(user, proof, update_id=receipt)["kind"] == "ignored"
assert expect(200,prefix+"status",proof,first)[1] == {"state":"approved", "telegramId":str(user)}
expect(403,prefix+"complete",proof,second)
expect(200,prefix+"complete",proof,first)
assert expect(200,"account",session=first)[1] == identity
assert set(identity) == {"accountId","email","role"}
assert expect(200,prefix+"link",session=first)[1] == {"telegramId":str(user)}
occupied, token = begin("link", second)
start(user,token)
decide(user,occupied)
expect(409,prefix+"complete",occupied,second)
assert expect(200,prefix+"link",session=second)[1] == {"telegramId":None}
cancelled, token = begin("login", email=email)
start(user,token)
decide(user,cancelled,"deny")
decide(user,cancelled)
assert expect(200,prefix+"status",cancelled)[1]["state"] == "cancelled"
expect(409,prefix+"complete",cancelled)
proof, token = begin("login", email=email)
assert start(other,token)["kind"] == "message"
assert expect(200,prefix+"status",proof)[1]["state"] == "pending"
assert start(user,token)["kind"] == "prompt"
decide(user,proof)
another, _ = begin("login", email=email)
expect(409,prefix+"complete",another)
# Fail the final state write for this synthetic attempt only. Both the session
# insert and consumption must roll back before the same approved request retries.
sql("ALTER TABLE identity.telegram_attempt ADD CONSTRAINT proof_27_rollback CHECK(id <> :'id' OR state <> 'consumed') NOT VALID;",id=proof["attemptId"])
try:
    failed, _ = expect(503,prefix+"complete",proof)
    assert not failed.get("Set-Cookie")
    assert expect(200,prefix+"status",proof)[1]["state"] == "approved"
    assert sql('SELECT count(*) FROM identity.session WHERE "userId"=:\'id\';',id=identity["accountId"]) == "1"
finally:
    sql("ALTER TABLE identity.telegram_attempt DROP CONSTRAINT proof_27_rollback;")
with ThreadPoolExecutor(2) as pool:
    results = list(pool.map(lambda _: api(prefix+"complete",proof),range(2)))
assert sorted(r[0] for r in results) == [200,409]
session = cookie(next(r[1] for r in results if r[0]==200))
assert not next(r[1] for r in results if r[0]==409).get("Set-Cookie")
assert expect(200,"account",session=session)[1]["accountId"] == identity["accountId"]
expect(403,"author",session=session)
operator = ["docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js"]
assert sql("SELECT count(*) FROM identity.author;") == "0", "A disposable stand without an author is required"
output(*operator,"grant",data=email+"\n")
try:
    assert expect(200,"author",session=session)[1]["accountId"] == identity["accountId"]
finally:
    output(*operator,"revoke",data=email+"\n")
expect(403,"author",session=session)
expired, token = begin("login", email=email)
start(user,token)
sql("UPDATE identity.telegram_attempt SET expires=now() WHERE id=:'id';",id=expired["attemptId"])
decide(user,expired)
assert expect(200,prefix+"status",expired)[1]["state"] == "expired"
expect(409,prefix+"complete",expired)
assert sql("SELECT count(*) FROM identity.telegram_link WHERE account_id=:'id' AND telegram_id=:'tg';",id=identity["accountId"],tg=user) == "1"
assert sql('SELECT count(*) FROM identity.session WHERE "userId"=:\'id\';', id=identity["accountId"]) == "2"
print(json.dumps({"revision":revision,"provider":"controlled","database":"PostgreSQL",
    "welcome":"sendMessage","rollback":"approved_without_session","provider403":"rejected","originalAccount":True,"concurrentComplete":[200,409],"persistedSessions":2,
    "duplicateAfterRestart":"ignored","guestAuthor":401,"buyerAuthor":403,"grantedAuthor":200,"revokedAuthor":403,"occupied":"conflict",
    "forwarded":"pending","cancelled":"cancelled","expired":"expired"}))
