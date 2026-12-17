"""Voluntary sign-in methods and account ownership on a synthetic stand."""

import json
import re
import time
from urllib.parse import parse_qs, quote, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from identity_fixture import (
    account,
    begin,
    cookie,
    decide,
    expect,
    output,
    prefix,
    start,
    status,
    user,
)

contact = "account/contact/"


def buyer(session):
    return expect(200, "account", session=session)[1]


def telegram(person):
    proof, token = begin("login")
    assert start(person, token)["purpose"] == "login"
    decide(person, proof)
    return cookie(expect(200, prefix + "complete", proof)[0])


def approve(step, person, purpose):
    token = parse_qs(urlparse(step["botUrl"]).query)["start"][0]
    prompt = start(person, token)
    assert prompt["purpose"] == purpose
    assert prompt["attemptId"][:8] == step["confirmationCode"]
    decide(person, prompt)


def code(address, subject):
    def mail(path):
        with urlopen(status["mailboxUrl"] + "/api/v1/" + path, timeout=4) as response:
            return json.load(response)

    for _ in range(50):
        for item in mail("messages")["messages"]:
            if item["Subject"] == subject and any(to["Address"] == address for to in item["To"]):
                return re.search(r"\b\d{6}\b", mail("message/" + item["ID"])["Text"]).group()
        time.sleep(0.1)
    raise AssertionError("Missing confirmation message")


def add_address(session, person, email):
    step = expect(
        200, contact + "begin", dict(kind="email", current="telegram", email=email), session
    )[1]
    command = dict(id=step["id"])
    expect(409, contact + "current", command, session)
    approve(step, person, "change-current")
    assert expect(200, contact + "current", command, session)[1]["state"] == "next"
    assert buyer(session)["email"] is None
    otp = code(email, "Подтверждение новой почты")
    expect(400, contact + "next", dict(command, code=otp, email="other@example.test"), session)
    return expect(200, contact + "next", dict(command, code=otp), session)[1]


session = telegram(user)
original = buyer(session)
assert original["email"] is None
address = f"added-{uuid4().hex}@example.test"
added = add_address(session, user, address)
assert added["state"] == "done"
assert buyer(session) == dict(original, email=address)
assert buyer(account(address)[1]) == buyer(telegram(user)) == buyer(session)
print("PASS: verified a voluntary second method without changing the buyer")


def recover_lost_telegram(author, person):
    session = telegram(person)
    before = buyer(session)
    expect(401, contact + "begin", dict(kind="unlink", current="email"), session)
    assert expect(200, prefix + "link", session=session)[1] == {"telegramId": str(person)}
    email = f"verified-{uuid4().hex}@example.test"
    request = dict(
        action="recover",
        accountId=before["accountId"],
        email=email,
        idempotencyKey=str(uuid4()),
        independentlyVerified=True,
    )
    url = status["url"] + "/author/support/students/" + quote(before["accountId"], safe="")
    with urlopen(Request(url, headers={"Cookie": author}), timeout=10) as response:
        form = response.read().decode().split('id="begin-recovery"', 1)[1].split("</form>", 1)[0]
        assert f'name="accountId" type="hidden" value="{before["accountId"]}"' in form
        assert 'type="checkbox" required' in form and 'type="email"' in form
    expect(403, "support", request, session)
    expect(400, "support", dict(request, independentlyVerified=False), author)
    expect(400, "support", dict(request, id=str(uuid4())), author)
    step = expect(200, "support", request, author)[1]
    assert step["state"] == "pending" and buyer(session) == before
    assert expect(200, "support", request, author)[1] == step
    confirm = dict(id=step["id"], code=code(email, "Подтверждение восстановления кабинета"))
    assert expect(200, "auth/recovery/confirm", confirm)[1]["state"] == "done"
    expect(401, "account", session=session)
    restored = account(email)[1]
    assert buyer(restored) == dict(before, email=email)
    assert expect(200, prefix + "link", session=restored)[1] == {"telegramId": None}
    assert buyer(telegram(person))["accountId"] != before["accountId"]
    print("PASS: lost Telegram only replaced after manual verification and a fresh email code")


owner_email, author = account()
operator = [
    "docker",
    "exec",
    "-i",
    status["project"] + "-api-1",
    "node",
    "dist/apps/server/author.js",
]
output(*operator, "grant", data=owner_email)
try:
    recover_lost_telegram(author, user + 1)
finally:
    output(*operator, "revoke", data=owner_email)


def add_telegram(email, session, person):
    step = expect(200, contact + "begin", dict(kind="telegram", current="email"), session)[1]
    command = dict(id=step["id"])
    otp = code(email, "Привязка Telegram")
    next_step = expect(200, contact + "current", dict(command, code=otp), session)[1]
    assert next_step["state"] == "next" and "botUrl" in next_step
    expect(409, contact + "next", command, session)
    approve(next_step, person, "change-next")
    return expect(200, contact + "next", command, session)[1]


def verify_new_telegram(person):
    email, session = account()
    before = buyer(session)
    result = add_telegram(email, session, person)
    assert result["state"] == "done"
    assert buyer(telegram(person)) == buyer(session) == before
    print("PASS: verified an email first, then linked a free Telegram account")


verify_new_telegram(user + 2)
