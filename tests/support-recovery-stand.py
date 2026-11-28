"""Recover a paid cabinet through the public site on an owned synthetic stand."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import time
from urllib.request import urlopen
from uuid import uuid4

from identity_fixture import (account, begin, cookie, decide, expect, output,
                              prefix, revision, start, status, user, web)
from support_bank_fixture import purchase, setup


def address():
    return f"recovery-{uuid4().hex}@example.test"


def message(email, subject):
    inbox = status["mailboxUrl"] + "/api/v1/"
    for _ in range(80):
        with urlopen(inbox + "messages", timeout=4) as response:
            messages = json.load(response)["messages"]
        for item in messages:
            if item["Subject"] == subject and any(to["Address"] == email for to in item["To"]):
                with urlopen(inbox + "message/" + item["ID"], timeout=4) as response:
                    return json.load(response)["Text"]
        time.sleep(.15)
    raise AssertionError("Expected synthetic mail missing: " + subject)


def sign_in(email):
    expect(200, "auth/request-code", {"email": email})
    text = message(email, "Код входа в кабинет")
    proof = re.search(r"\b\d{6}\b", text).group()
    return cookie(expect(200, "auth/sign-in", {"email": email, "code": proof})[0])


def verification(email, challenge):
    text = message(email, "Подтверждение восстановления кабинета")
    path = "/account/recovery?id=" + challenge["id"]
    assert path in text
    with urlopen(web + path, timeout=5) as response:
        assert response.status == 200 and "код" in response.read().decode().lower()
    return {"id": challenge["id"], "code": re.search(r"введи код (\d{6})", text).group(1)}


def identity(session):
    return expect(200, "account", session=session)[1]


def telegram_session(email):
    proof, token = begin("login", email=email)
    assert start(user, token)["purpose"] == "login"
    decide(user, proof)
    return cookie(expect(200, prefix + "complete", proof)[0])


author_email, author = account()
buyer_email, buyer = account()
other_email, other = account()
original = identity(buyer)
other_account = identity(other)
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=author_email)

try:
    def course(action, **fields):
        return expect(200, "courses", {"action": action, **fields}, author)[1]

    course_id = course("create", title="Основы рисунка")["id"]
    lesson_id = course("addLesson", courseId=course_id, version=1, title="Линия",
                       text="Упражнение", publish=True)["materialId"]
    course("publishProgramme", courseId=course_id, version=2)
    setup()
    order = purchase(author, buyer, course_id, 37000)["order"]
    lesson = f"courses/{course_id}/lessons/{lesson_id}"
    expect(200, lesson + "/progress", {"completed": True}, buyer)

    link, token = begin("link", buyer)
    assert start(user, token)["purpose"] == "link"
    decide(user, link)
    expect(200, prefix + "complete", link, buyer)
    second_session = telegram_session(buyer_email)

    def command(email):
        return {"action": "recover", "id": order, "email": email,
                "idempotencyKey": str(uuid4()), "independentlyVerified": True}

    def initiate(email):
        request = command(email)
        result = expect(200, "support", request, author)[1]
        assert result["state"] == "pending"
        return request, result

    def confirm(expected, proof):
        return expect(expected, "auth/recovery/confirm", proof)[1]

    request = command(address())
    expect(401, "support", request)
    expect(403, "support", request, buyer)
    expect(400, "support", {**request, "independentlyVerified": False}, author)
    assert expect(409, "support", command(other_email), author)[1]["error"] == "conflict"
    assert identity(other) == other_account

    # A free address is taken by a different account before the code is used.
    racing_email = address()
    _, racing = initiate(racing_email)
    racing_proof = verification(racing_email, racing)
    racing_session = sign_in(racing_email)
    racing_account = identity(racing_session)
    assert confirm(409, racing_proof)["error"] == "conflict"
    assert identity(buyer) == identity(second_session) == original
    assert identity(racing_session) == racing_account
    assert expect(200, "auth/telegram/link", session=buyer)[1] == {"telegramId": str(user)}

    new_email = address()
    request, challenge = initiate(new_email)
    assert expect(200, "support", request, author)[1] == challenge
    assert expect(409, "support", {**request, "email": address()}, author)[1]["error"] == "conflict"
    proof = verification(new_email, challenge)
    wrong_code = str((int(proof["code"]) + 1) % 1_000_000).zfill(6)
    assert confirm(400, {**proof, "code": wrong_code})["error"] == "invalid_code"
    assert identity(buyer) == identity(second_session) == original

    done = {"id": challenge["id"], "state": "done"}
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(lambda _: confirm(200, proof), range(2))) == [done, done]
    expect(401, "account", session=buyer)
    expect(401, "account", session=second_session)
    recovered = sign_in(new_email)
    assert expect(200, "support", request, author)[1] == done
    assert confirm(200, proof) == done
    assert identity(recovered) == {**original, "email": new_email}
    assert expect(200, "auth/telegram/link", session=recovered)[1] == {"telegramId": None}
    blocked, token = begin("login", email=new_email)
    assert start(user, token)["kind"] == "message"
    expect(409, prefix + "complete", blocked)
    assert expect(200, lesson, session=recovered)[1]["completed"]
    paid_orders = expect(200, "commerce/orders", session=recovered)[1]
    assert any(row["id"] == order and row["paid"] and row["issued"] for row in paid_orders)
    assert identity(racing_session) == racing_account
    assert identity(other) == other_account

    print(json.dumps({"revision": revision, "provider": "controlled", "mail": "Mailpit",
                      "ownerOnly": True, "independentEvidence": True, "conflictsSafe": True,
                      "sameCabinetAndProgress": True, "oldSessionsRevoked": True,
                      "telegramUnlinked": True, "idempotent": True}))
finally:
    output(*role, "revoke", data=author_email)
