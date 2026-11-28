"""Public cabinet operations and controlled private-chat updates on an owned build."""
from concurrent.futures import ThreadPoolExecutor
from http.cookies import SimpleCookie
from itertools import count
import json
import re
import secrets
import subprocess
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

def output(*args, data=None):
    return subprocess.check_output(args, input=data, text=True).strip()

status = json.loads(output("./stand", "status"))
revision = output("git", "rev-parse", "HEAD")
assert status["owned"] and status["revision"] == revision and status["health"] == "ready"
assert status["telegramMode"] == "controlled" and status["mailMode"] == "local"
web = status["url"]
bot = status["project"] + "-telegram-1"
db = status["project"] + "-postgres-1"
user = 1000000000 + secrets.randbelow(800000000)
other = user + 1
updates = count(secrets.randbits(42))
prefix = "auth/telegram/"

def api(path, body=None, session=None):
    headers = {"Content-Type": "application/json", "Origin": web}
    if session:
        headers["Cookie"] = session
    req = Request(web + "/api/v1/" + path, headers=headers,
                  data=json.dumps(body).encode() if body is not None else None)
    try:
        response = urlopen(req, timeout=15)
    except HTTPError as err:
        response = err
    with response:
        return response.status, response.headers, json.load(response)

def expect(code, path, body=None, session=None):
    actual, headers, result = api(path, body, session)
    assert actual == code, (path, actual, code, result.get("error"))
    return headers, result

def cookie(headers):
    jar = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        jar.load(value)
    assert jar and all(value["httponly"] for value in jar.values())
    return "; ".join(f"{key}={value.value}" for key, value in jar.items())

def account():
    email = f"reader-{uuid4().hex}@example.test"
    expect(200, "auth/request-code", {"email": email})
    mailbox = status["mailboxUrl"] + "/api/v1/"
    for _ in range(50):
        with urlopen(mailbox + "messages", timeout=3) as response:
            messages = json.load(response)["messages"]
        message = next((m for m in messages if any(p["Address"] == email for p in m["To"])), None)
        if message:
            with urlopen(mailbox + "message/" + message["ID"], timeout=3) as response:
                code = re.search(r"\b\d{6}\b", json.load(response)["Text"]).group()
            return email, cookie(expect(200, "auth/sign-in", {"email": email, "code": code})[0])
        time.sleep(.1)
    raise AssertionError("Local OTP missing")

def begin(purpose, session=None, email=None):
    _, result = expect(200, prefix + "begin", {"purpose":purpose, **({"email": email} if email else {})}, session)
    assert result.pop("confirmationCode") == result["attemptId"][:8]
    url = urlparse(result.pop("botUrl"))
    assert url.hostname == "telegram.invalid"
    return result, parse_qs(url.query)["start"][0]

def update(sender, text, callback=False, update_id=None, delivery="delivered"):
    person = {"id": sender, "is_bot": False}
    chat = {"type": "private", "id": sender}
    event = {"callback_query": {"id": "synthetic", "from": person, "message": {"chat": chat}, "data": text}} if callback else {
        "message": {"chat": chat, "from": person, "text": text}}
    event["update_id"] = next(updates) if update_id is None else update_id
    return json.loads(output("docker","exec","-i",bot,"node","dist/apps/telegram/controlled.js",delivery,data=json.dumps(event)))

def start(sender, token):
    return update(sender, "/start " + token)

def decide(sender, attempt, choice="approve", update_id=None):
    return update(sender, choice + ":" + attempt["attemptId"], True, update_id)

def sql(statement, **variables):
    args = [item for key, value in variables.items() for item in ("-v", f"{key}={value}")]
    return output("docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", *args, data=statement)

material = update(user, "/start")
assert material["method"] == "sendDocument" and material["accountUrl"] == web + "/account"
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
    "freeFile":"sendDocument","rollback":"approved_without_session","provider403":"rejected","originalAccount":True,"concurrentComplete":[200,409],"persistedSessions":2,
    "duplicateAfterRestart":"ignored","guestAuthor":401,"buyerAuthor":403,"grantedAuthor":200,"revokedAuthor":403,"occupied":"conflict",
    "forwarded":"pending","cancelled":"cancelled","expired":"expired"}))
