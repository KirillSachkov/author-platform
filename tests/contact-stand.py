"""Verify contact replacement using ordinary account operations and a controlled bot."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import re
import secrets
import time
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from identity_fixture import (account, api, begin, cookie, decide, expect, output,
                              prefix, revision, sql, start, status, user)

route = "account/contact/"


def mail(email, subject):
    def read(path):
        with urlopen(status["mailboxUrl"] + "/api/v1/" + path, timeout=4) as response:
            return json.load(response)
    for _ in range(100):
        for item in read("messages")["messages"]:
            if item["Subject"] == subject and any(to["Address"] == email for to in item["To"]):
                return read("message/" + item["ID"])["Text"]
        time.sleep(.15)
    raise AssertionError("Expected synthetic mail missing: " + subject)


def otp(address, subject):
    return re.search(r"\b\d{6}\b", mail(address, subject)).group()


def change(kind, current="email", email=None):
    fields = {"kind": kind, "current": current}
    if email:
        fields["email"] = email
    return expect(200, route + "begin", fields, session)[1]


def step(action, attempt, code=None, expected=200):
    body = {"id": attempt["id"]}
    if code is not None:
        body["code"] = code
    return expect(expected, route + action, body, session)[1]


def chat(attempt, sender, purpose, choice="approve"):
    token = parse_qs(urlparse(attempt["botUrl"]).query)["start"][0]
    reply = start(sender, token)
    assert reply["purpose"] == purpose
    assert reply["attemptId"][:8] == attempt["confirmationCode"]
    decide(sender, reply, choice)


def link(sender, session):
    proof, token = begin("link", session)
    start(sender, token)
    decide(sender, proof)
    expect(200, prefix + "complete", proof, session)


def telegram_login(email, sender, allowed):
    proof, token = begin("login", email=email)
    prompt = start(sender, token)
    if not allowed:
        assert prompt["kind"] == "message"
        expect(409, prefix + "complete", proof)
        return
    decide(sender, proof)
    headers, _ = expect(200, prefix + "complete", proof)
    assert expect(200, "account", session=cookie(headers))[1]["accountId"] == account_id
    return cookie(headers)


def direct(path, token, body=None):
    # The ordinary delegated client talks directly to the API within the installation.
    script = """const chunks=[];for await(const chunk of process.stdin)chunks.push(chunk);
    const {path,token,body}=JSON.parse(Buffer.concat(chunks));const r=await fetch('http://localhost:8080/api/v1/'+path,
    {method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body??undefined)});
    console.log(r.status);"""
    return int(output("docker", "exec", "-i", status["project"] + "-api-1", "node",
                      "--input-type=module", "-e", script, data=json.dumps(dict(path=path, token=token, body=body))))


old_email, session = account()
occupied, other_session = account()
new_email = f"replacement-{uuid4().hex}@example.test"
account_id = expect(200, "account", session=session)[1]["accountId"]
link(user, session)
link(user + 1, other_session)
expect(401, route + "begin", {"kind": "unlink", "current": "email"})
expect(403, "author", session=session)
operator = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
assert sql("SELECT count(*) FROM identity.author;") == "0"
output(*operator, "grant", data=old_email)
# Future commerce/learning modules are represented only by synthetic reference rows.
# This independent relation is test data, never an application migration or payment.
table = "contact_proof_" + uuid4().hex
sql(f"""CREATE TABLE {table}(id int PRIMARY KEY,kind text,account_id text REFERENCES identity."user"(id),value int);
INSERT INTO {table} VALUES (101,'purchase',:'id',17500),(102,'subscription',:'id',30),
(103,'progress',:'id',45),(104,'entitlement',:'id',1);""", id=account_id)
def preserved():
    assert expect(200, "author", session=session)[1]["accountId"] == account_id
    assert sql(f"SELECT id||':'||kind||':'||value FROM {table} WHERE account_id=:'id' ORDER BY id;", id=account_id).splitlines() == [
        "101:purchase:17500", "102:subscription:30", "103:progress:45", "104:entitlement:1"]


try:
    token = secrets.token_urlsafe(32)
    expect(200,"delegation/connect",{"fingerprint":sha256(token.encode()).hexdigest()},session)
    assert direct("delegation/context",token) == 200
    assert direct(route+"begin",token,{"kind":"unlink","current":"email"}) == 401
    cancelled_address=f"cancelled-{uuid4().hex}@example.test"
    cancelled = change("email", "email", cancelled_address)
    expect(403, route+"status", {"id":cancelled["id"]}, other_session)
    assert step("current", cancelled, otp(old_email, "Смена почты"))["state"] == "next"
    assert step("cancel", cancelled)["state"] == "cancelled"
    step("next", cancelled, otp(cancelled_address, "Подтверждение новой почты"), 409)
    assert step("status", cancelled) == step("status", cancelled) == {"id":cancelled["id"],"state":"cancelled"}
    assert expect(200,"account",session=session)[1]["email"] == old_email
    preserved()

    def email_proof(address):
        attempt = change("email","telegram",address)
        chat(attempt,user,"change-current")
        assert step("current",attempt)["state"] == "next"
        return attempt

    def new_telegram(address,sender,expected):
        attempt = change("telegram")
        proof = step("current",attempt,otp(address,"Замена Telegram"))
        assert step("status",attempt) == proof
        telegram_login(address,user,True)
        step("next",attempt,expected=409)
        chat(proof,sender,"change-next")
        step("next",attempt,expected=expected)
        preserved()
        return attempt

    new_telegram(old_email,user+1,409)
    assert expect(200,prefix+"link",session=other_session)[1]["telegramId"] == str(user+1)
    conflict = email_proof(occupied)
    step("next",conflict,otp(occupied,"Подтверждение новой почты"),409)
    assert expect(200,"account",session=other_session)[1]["email"] == occupied
    preserved()
    for stage in ["current","next"]:
        attempt = change("email","telegram",new_email) if stage == "current" else email_proof(f"expired-{uuid4().hex}@example.test")
        sql("UPDATE identity.contact_change SET expires=now() WHERE id=:'id';",id=attempt["id"])
        assert step(stage,attempt,expected=409)["error"] == "expired"
    elsewhere = telegram_login(old_email,user,True)
    attempt = email_proof(new_email)
    code = otp(new_email,"Подтверждение новой почты")
    wrong_code = str((int(code)+1)%1000000).zfill(6)
    assert step("next",attempt,wrong_code,400)["error"] == "invalid_code"
    alternate = f"alternate-{uuid4().hex}@example.test"
    rival = email_proof(alternate)
    confirmations = [(new_email, attempt, code), (alternate, rival, otp(alternate,"Подтверждение новой почты"))]
    def complete(item):
        address, request, proof = item
        return address, api(route+"next",{"id":request["id"],"code":proof},session)[0]
    chaos = status["mailboxUrl"]+"/api/v1/chaos"
    def configure_mail(value):
        with urlopen(Request(chaos,method="PUT",headers={"Content-Type":"application/json"},data=json.dumps(value).encode()),timeout=5) as response:
            assert response.status == 200
    with urlopen(chaos,timeout=5) as response:
        previous_mail = json.load(response)
    try:
        configure_mail({"Recipient":{"ErrorCode":451,"Probability":100}})
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(complete,confirmations))
        assert sorted(status_code for _,status_code in results) == [200,409]
        for _ in range(50):
            if sql("SELECT count(*) FROM identity.contact_notification WHERE recipient=:'address' AND retry_after>now();",address=old_email) == "1":
                break
            time.sleep(.1)
        else:
            raise AssertionError("Failed notification was not rescheduled")
    finally:
        configure_mail(previous_mail)
    sql("UPDATE identity.contact_notification SET retry_after=now() WHERE recipient=:'address';",address=old_email)
    new_email = next(address for address,status_code in results if status_code == 200)
    winner = next(item for item in confirmations if item[0] == new_email)
    step("next",winner[1],winner[2],409)
    assert expect(200,"account",session=session)[1]["email"] == new_email
    # The device that changed the contact stays signed in, the others do not.
    expect(401,"account",session=elsewhere)
    mail(old_email,"Почта кабинета изменена")
    expect(200,"auth/request-code",{"email":old_email})
    old_session = cookie(expect(200,"auth/sign-in",{"email":old_email,"code":otp(old_email,"Код входа в кабинет")})[0])
    assert expect(200,"account",session=old_session)[1]["accountId"] != account_id
    expect(403,"author",session=old_session)
    expect(200,"auth/request-code",{"email":new_email})
    session = cookie(expect(200,"auth/sign-in",{"email":new_email,"code":otp(new_email,"Код входа в кабинет")})[0])
    preserved()
    assert direct("delegation/context",token) == 200

    new_telegram(new_email,user+2,200)
    telegram_login(new_email,user,False)
    telegram_login(new_email,user+2,True)
    unlink = change("unlink")
    login, token = begin("login", email=new_email)
    start(user+2,token)
    decide(user+2,login)
    stale_link, token = begin("link",session)
    start(user+2,token)
    decide(user+2,stale_link)
    unlink_code = otp(new_email,"Отвязка Telegram")
    with ThreadPoolExecutor(2) as pool:
        sign_in = pool.submit(api,prefix+"complete",login)
        removal = pool.submit(api,route+"current",{"id":unlink["id"],"code":unlink_code},session)
        assert removal.result()[0] == 200
        concurrent_login, headers, _ = sign_in.result()
        # A sign-in that wins the race still loses its session with the removed Telegram.
        if concurrent_login == 200:
            expect(401,"account",session=cookie(headers))
        assert concurrent_login in [200,409]
    expect(409,prefix+"complete",stale_link,session)
    step("current",unlink,expected=409)
    assert expect(200,prefix+"link",session=session)[1]["telegramId"] is None
    telegram_login(new_email,user+2,False)
    cursor, changes = "0", []
    while True:
        page = expect(200, "events?limit=100&after=" + cursor, session=session)[1]
        if not page["events"]:
            break
        changes.extend((e["type"], e["objects"]["contact"]) for e in page["events"]
                       if e["objects"].get("account") == account_id and e["type"] in ("account.linked", "account.unlinked"))
        cursor = page["nextCursor"]
    assert [kind for kind, _ in changes] == ["account.linked", "account.unlinked", "account.linked", "account.unlinked"]
    assert changes[0][1] == changes[1][1] != changes[2][1] == changes[3][1]
    assert sql("SELECT previous_telegram||':'||coalesce(next_telegram,'none') FROM identity.membership_reconciliation WHERE account_id=:'id' AND bot='controlled' ORDER BY created_at;",id=account_id).splitlines() == [f"{user}:{user+2}", f"{user+2}:none"]
    preserved()
finally:
    current_email = expect(200,"account",session=session)[1]["email"]
    try:
        expect(200, "delegation/revoke", {}, session)
    finally:
        output(*operator,"revoke",data=current_email)
        sql(f"DROP TABLE {table};")

print(json.dumps({"revision":revision,"database":"PostgreSQL","provider":"controlled","mail":"Mailpit",
    "guest":401,"buyerAuthor":403,"author":200,"delegatedRead":200,"delegatedChange":401,
    "foreignSession":403,"concurrentConfirmation":[200,409],"bothStagesExpire":True,
    "emailConflict":"preserved","telegramConflict":"preserved","oldEmailNotification":"worker_retry_delivered",
    "oldContactAccess":False,"sameAccountAndRole":True,"syntheticReferenceRows":4,
    "concurrentLoginDuringUnlink":concurrent_login,"staleRelink":409,"reconciliationJobs":2,"externalMembership":"not exercised"}))
