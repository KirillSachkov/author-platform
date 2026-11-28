"""Recover a paid cabinet through the public site on an owned synthetic stand."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import os
from pathlib import Path
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from identity_fixture import (account, begin, cookie, decide, expect, output,
                              prefix, revision, sql, start, status, user, web)
from support_bank_fixture import purchase, setup, wait
from identity_fixture import bot, updates
from community_purchase import submit_join, submit_membership


def address():
    return f"recovery-{uuid4().hex}@example.test"


inbox = status["mailboxUrl"] + "/api/v1/"


def messages_for(email, subject):
    with urlopen(inbox + "messages", timeout=4) as response:
        messages = json.load(response)["messages"]
    return [item for item in messages
            if item["Subject"] == subject and any(to["Address"] == email for to in item["To"])]


def message(email, subject):
    for _ in range(80):
        for item in messages_for(email, subject):
            with urlopen(inbox + "message/" + item["ID"], timeout=4) as response:
                return json.load(response)["Text"]
        time.sleep(.15)
    raise AssertionError("Expected synthetic mail missing: " + subject)


def mail_chaos(config):
    with urlopen(Request(inbox + "chaos", method="PUT", data=json.dumps(config).encode(),
                         headers={"Content-Type": "application/json"}), timeout=4) as response:
        assert response.status == 200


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
    community_profile = "COMMUNITY_SETTINGS=" in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text()
    targets = ["00000000-0000-4000-8000-000000000038","00000000-0000-4000-8000-000000000039"]
    order = purchase(author,buyer,course_id,37000,communities=targets if community_profile else ())["order"]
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
    request = command(new_email)
    with urlopen(inbox + "chaos", timeout=4) as response:
        initial_chaos = json.load(response)
    try:
        mail_chaos({"Recipient": {"ErrorCode": 451, "Probability": 100}})
        assert expect(503, "support", request, author)[1]["error"] == "delivery_failed"
        durable_id = sql("SELECT id FROM identity.account_recovery WHERE idempotency_key=:'key'",
                         key=request["idempotencyKey"])
        assert durable_id, "Recovery challenge must remain after SMTP failure"
        assert identity(buyer) == identity(second_session) == original
    finally:
        mail_chaos(initial_chaos)
    challenge = expect(200, "support", request, author)[1]
    assert challenge == {"id": durable_id, "state": "pending"}
    assert expect(200, "support", request, author)[1] == challenge
    assert expect(409, "support", {**request, "email": address()}, author)[1]["error"] == "conflict"
    proof = verification(new_email, challenge)
    assert len(messages_for(new_email, "Подтверждение восстановления кабинета")) == 1

    # Simulate losing the database acknowledgement after SMTP accepted the mail.
    sql("UPDATE identity.account_recovery SET delivered_at=NULL WHERE id=:'id'",
        id=challenge["id"])
    assert expect(200, "support", request, author)[1] == challenge
    for _ in range(80):
        replays = messages_for(new_email, "Подтверждение восстановления кабинета")
        if len(replays) >= 2:
            break
        time.sleep(.15)
    assert len(replays) == 2
    for item in replays:
        with urlopen(inbox + "message/" + item["ID"], timeout=4) as response:
            text = json.load(response)["Text"]
        assert "/account/recovery?id=" + proof["id"] in text
        assert re.search(r"введи код (\d{6})", text).group(1) == proof["code"]

    wrong_code = str((int(proof["code"]) + 1) % 1_000_000).zfill(6)
    assert confirm(400, {**proof, "code": wrong_code})["error"] == "invalid_code"
    assert identity(buyer) == identity(second_session) == original

    state_file = "/tmp/community-provider.json"
    channel,chat,independent="-1003800","-1003801","-1003802"
    def save_state(state):
        output("docker","exec","-i",bot,"sh","-c","cat > "+state_file+".tmp && mv "+state_file+".tmp "+state_file,data=json.dumps(state))
    def read_state():
        return json.loads(output("docker","exec",bot,"cat",state_file))
    if community_profile:
        fixture = Path(__file__).with_name("community-provider-fixture.mjs").read_text()
        save_state({"members":{independent+":"+str(user):"member"},"events":[]})
        output("docker","exec","-i",bot,"sh","-c","cat > /tmp/community-provider.mjs",data=fixture)
        output("docker","exec","-d","-w","/app/dist/packages",bot,"sh","-c","node --input-type=module < /tmp/community-provider.mjs")

    def join_managed(session,target,chat_id):
        path="community/target-"+target
        invitation=expect(200,path+"/"+target,{},session)[1]["url"]
        assert submit_join(invitation,user,next(updates),chat_id)
        wait(lambda: expect(200,path,session=session)[1]["rows"][0]["state"]=="member")
        assert submit_membership(chat_id,user,next(updates),invitation)
    if community_profile:
        save_state({**read_state(),"manualApprovalRace":chat,"deferredApproval":channel})
        for target,chat_id in zip(targets,(channel,chat),strict=True):
            if chat_id==channel:
                url=expect(200,"community/target-"+target+"/"+target,{},buyer)[1]["url"]
                assert submit_join(url,user,next(updates),channel)
                wait(lambda:["dispatch",channel,str(user)] in read_state()["events"])
            else:
                join_managed(buyer,target,chat_id)
                assert ["missing",chat,str(user)] in read_state()["events"]
        save_state({**read_state(),"offlineChats":[channel]})

    done = {"id": challenge["id"], "state": "done"}
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(lambda _: confirm(200, proof), range(2))) == [done, done]
    expect(401, "account", session=buyer)
    expect(401, "account", session=second_session)
    recovered = sign_in(new_email)
    assert expect(200, "support", request, author)[1] == done
    assert confirm(200, proof) == done
    assert len(messages_for(new_email, "Подтверждение восстановления кабинета")) == 2
    assert identity(recovered) == {**original, "email": new_email}
    assert expect(200, "auth/telegram/link", session=recovered)[1] == {"telegramId": None}
    if community_profile:
        # First attempt fails while the provider is offline. Resume the same durable job.
        job = sql("SELECT change_id FROM identity.membership_reconciliation WHERE previous_telegram=:'person' AND account_id=:'account'",
                  person=str(user), account=original["accountId"])
        assert job
        wait(lambda: sql("SELECT completed_at IS NULL AND retry_after>now() FROM identity.membership_reconciliation WHERE change_id=:'job'",job=job)=="t")
        wait(lambda:read_state()["members"].get(chat+":"+str(user))=="left")
        assert read_state()["members"][independent+":"+str(user)]=="member"
        assert channel+":"+str(user) not in read_state()["members"]
        save_state({**read_state(),"offlineChats":[],"trackOutside":True})
        sql("UPDATE identity.membership_reconciliation SET retry_after=now() WHERE change_id=:'job'",job=job)
        wait(lambda:["outside",channel,str(user)] in read_state()["events"])
        assert sql("SELECT completed_at IS NULL FROM identity.membership_reconciliation WHERE change_id=:'job'",job=job)=="t"
        save_state({**read_state(),"applyDeferred":True})
        wait(lambda:read_state()["members"].get(channel+":"+str(user))=="member")
        assert not submit_membership(channel,user,next(updates))
        assert sql("SELECT completed_at IS NULL FROM identity.membership_reconciliation WHERE change_id=:'job'",job=job)=="t"
        assert submit_membership(channel,user,next(updates),url)
        assert ["declineChatJoinRequest",channel,str(user)] not in read_state()["events"]
        sql("UPDATE identity.membership_reconciliation SET retry_after=now() WHERE change_id=:'job'",job=job)
        wait(lambda: sql("SELECT completed_at IS NOT NULL FROM identity.membership_reconciliation WHERE change_id=:'job'",job=job)=="t")
        assert read_state()["members"][channel+":"+str(user)]=="left"
        assert read_state()["members"][independent+":"+str(user)]=="member"
        assert read_state()["events"].count(["unbanChatMember",chat,str(user)])==1

    blocked, token = begin("login", email=new_email)
    assert start(user, token)["kind"] == "message"
    expect(409, prefix + "complete", blocked)
    if community_profile:
        link,token=begin("link",recovered)
        start(user,token); decide(user,link)
        expect(200,prefix+"complete",link,recovered)
    assert expect(200, lesson, session=recovered)[1]["completed"]
    paid_orders = expect(200, "commerce/orders", session=recovered)[1]
    assert any(row["id"] == order and row["paid"] and row["issued"] for row in paid_orders)
    assert identity(racing_session) == racing_account
    assert identity(other) == other_account
    if community_profile:
        # Pause the worker while the retained membership changes cabinets.
        successor = purchase(author,other,course_id,37008,communities=targets)
        worker=status["project"]+"-worker-1"
        def recover_to(sale,email):
            req={**command(email),"id":sale}
            challenge=expect(200,"support",req,author)[1]
            confirm(200,verification(email,challenge))
        output("docker","stop",worker)
        try:
            target=targets[1]
            url=expect(200,"community/target-"+target+"/"+target,{},recovered)[1]["url"]
            assert submit_join(url,user,next(updates),chat)
            state=read_state();state["members"][chat+":"+str(user)]="member";save_state(state)
            # Recovery completes before any worker sees the administrator's approval.
            recover_to(order,address())
            assert submit_membership(chat,user,next(updates),url)
            assert sql("SELECT count(*) FROM activity.event WHERE kind='community.joined' AND objects->>'account'=:'a' AND objects->>'community'=:'t'",a=original["accountId"],t=target)=="2"
            proof,token=begin("link",other)
            start(user,token); decide(user,proof)
            expect(200,prefix+"complete",proof,other)
            target=targets[0]
            another=expect(200,"community/target-"+target+"/"+target,{},other)[1]["url"]
            assert submit_join(another,user,next(updates),channel)
            foreign="https://t.me/+independent"
            assert not submit_join(foreign,user,next(updates),channel)
            state=read_state();state["members"][channel+":"+str(user)]="member";save_state(state)
            assert submit_membership(channel,user,next(updates),foreign)
        finally:
            output("docker","start",worker)
        wait(lambda:sql("SELECT count(*) FROM identity.membership_reconciliation WHERE account_id=:'a' AND completed_at IS NULL",a=original["accountId"])=="0")
        assert read_state()["members"][chat+":"+str(user)]=="member"
        recover_to(successor["order"],address())
        wait(lambda:read_state()["members"][chat+":"+str(user)]=="left")
        assert read_state()["members"][independent+":"+str(user)]=="member"
        assert read_state()["members"][channel+":"+str(user)]=="member"
    if community_profile:
        wait(lambda:json.loads(output("./stand","status"))["health"]=="ready")
    print(json.dumps({"revision": revision, "provider": "controlled", "mail": "Mailpit",
                      "ownerOnly": True, "independentEvidence": True, "conflictsSafe": True,
                      "sameCabinetAndProgress": True, "oldSessionsRevoked": True,
                      "telegramUnlinked": True, "idempotent": True, "smtpRetry": True}))
finally:
    output(*role, "revoke", data=author_email)
