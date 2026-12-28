"""Voluntary sign-in methods and account ownership on a synthetic stand."""

from concurrent.futures import ThreadPoolExecutor
import json
import re
import os
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
import time
from urllib.parse import parse_qs, quote, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import publish_test_offer
from combined_purchases import hold_catalog, purchase_history, waiting_for_catalog
from controlled_evidence import report_passed
from stand_lock import hold_lock
from support_bank_fixture import wait
from identity_fixture import (
    account,
    api,
    sql,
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


def add_address(session, person, email, expected=200):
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
    return expect(expected, contact + "next", dict(command, code=otp), session)[1]


session = telegram(user)
original = buyer(session)
assert original["email"] is None
address = f"added-{uuid4().hex}@example.test"
added = add_address(session, user, address)
assert added["state"] == "done"
assert buyer(session) == dict(original, email=address)
assert buyer(account(address)[1]) == buyer(telegram(user)) == buyer(session)
print("PASS: verified a voluntary second method without changing the buyer")


def delegation_check(author, command, response):
    with TemporaryDirectory() as directory:
        env = {**os.environ, "XDG_CONFIG_HOME": directory}
        fingerprint = subprocess.check_output(
            ["./author-mcp", "setup", status["project"]], env=env, text=True
        ).strip()

        def delegated():
            reply = subprocess.check_output(
                ["node", "dist/tests/mcp-sdk-client.js"],
                env=env,
                input=json.dumps(command) + "\n",
                text=True,
                timeout=60,
            )
            return json.loads(reply)

        expect(200, "delegation/connect", {"fingerprint": fingerprint}, author)
        try:
            assert delegated()["structuredContent"] == response
        finally:
            expect(200, "delegation/revoke", {}, author)
        denied = delegated()
        assert denied["isError"] and denied["structuredContent"] == {"error": "sign_in_required"}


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
    for headers, denied in [({}, 401), ({"Cookie": session}, 403)]:
        try:
            with urlopen(Request(url, headers=headers), timeout=10):
                raise AssertionError("Private buyer card available without author access")
        except HTTPError as error:
            assert error.code == denied and 'id="begin-recovery"' not in error.read().decode()
    expect(403, "support", request, session)
    expect(400, "support", dict(request, independentlyVerified=False), author)
    expect(400, "support", dict(request, id=str(uuid4())), author)
    step = expect(200, "support", request, author)[1]
    assert step["state"] == "pending" and buyer(session) == before
    assert expect(200, "support", request, author)[1] == step
    delegation_check(author, request, step)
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


def released_telegram():
    _, other_session = account()
    proof, token = begin("link", other_session)
    assert start(user, token)["purpose"] == "link"
    decide(user, proof)
    removal = expect(200, contact + "begin", dict(kind="unlink", current="email"), session)[1]
    command = dict(id=removal["id"], code=code(address, "Отвязка Telegram"))
    assert expect(200, contact + "current", command, session)[1]["state"] == "done"
    expect(409, prefix + "complete", proof, other_session)
    for check in (session, other_session):
        assert expect(200, prefix + "link", session=check)[1]["telegramId"] is None
    print("PASS: an approval for an occupied Telegram cannot be used after unlinking")


released_telegram()


def review(result, address, person):
    assert result["state"] == "review"
    preview = result["preview"]
    assert preview["email"] == address and preview["telegramId"] == str(person)
    assert len(result["confirmation"]) == 36
    return dict(id=result["id"], confirmation=result["confirmation"], agree=True)


def confirm_occupied_telegram(person):
    email, mail = account()
    chat = telegram(person)
    before = [buyer(mail), buyer(chat)]
    proof, token = begin("link", mail)
    assert start(person, token)["purpose"] == "link"
    decide(person, proof)
    assert expect(409, prefix + "complete", proof, mail)[1] == {"error": "conflict"}
    command = dict(kind="telegram", current="email", fromLink=proof)
    expect(409, contact + "begin", command, account()[1])
    expect(
        409, contact + "begin", dict(command, fromLink=dict(proof, browserSecret="x" * 43)), mail
    )

    def complete_step(who, expected):
        step = expect(200, contact + "begin", command, mail)[1]
        verify = dict(id=step["id"], code=code(email, "Привязка Telegram"))
        next_step = expect(200, contact + "current", verify, mail)[1]
        approve(next_step, who, "change-next")
        return expect(expected, contact + "next", dict(id=step["id"]), mail)[1]

    assert complete_step(person + 1, 409) == {"error": "conflict"}
    assert expect(200, prefix + "link", session=mail)[1] == {"telegramId": None}
    assert [buyer(mail), buyer(chat)] == before
    preview = complete_step(person, 200)
    review(preview, email, person)
    expect(200, contact + "cancel", dict(id=preview["id"]), mail)
    print("PASS: the occupied Telegram and owner remain pinned throughout the second verification")


def combine_empty(person, from_email):
    email, mail_session = account()
    tg_session = telegram(person)
    mail_id = buyer(mail_session)["accountId"]
    tg_id = buyer(tg_session)["accountId"]
    assert mail_id != tg_id
    # Both cabinets wait for the club. The earlier place stays, a refusal of messages wins.
    sql(
        """INSERT INTO commerce_club_waitlist(account_id,source,via,joined_at,consented_at,stopped_at)
           VALUES (:'mail','video','site',now()-interval '2 days',now(),NULL),
                  (:'chat','post','bot',now()-interval '1 day',now(),now())""",
        mail=mail_id,
        chat=tg_id,
    )
    if from_email:
        sql("INSERT INTO identity.imported_buyer(account_id,used) VALUES (:'id',true)", id=mail_id)
        initial, opposite = mail_session, tg_session
        result = add_telegram(email, initial, person)
    else:
        initial, opposite = tg_session, mail_session
        result = add_address(initial, person, email)
    command = review(result, email, person)
    assert result["preview"]["purchases"] == result["preview"]["rights"] == 0
    assert expect(200, contact + "status", {"id": command["id"]}, initial)[1] == result
    expect(403, contact + "merge", command, opposite)
    expect(400, contact + "merge", dict(command, agree=False), initial)
    expect(400, contact + "merge", dict(command, email="wrong@example.test"), initial)
    expect(409, contact + "merge", dict(command, confirmation=str(uuid4())), initial)
    sibling = account(email)[1] if from_email else telegram(person)
    expect(403, contact + "merge", command, sibling)
    assert buyer(mail_session)["accountId"] == mail_id and buyer(tg_session)["accountId"] == tg_id
    assert buyer(tg_session)["email"] is None
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: api(contact + "merge", command, initial), range(2)))
    assert len([r for r in results if r[0] == 200 and r[2]["state"] == "merged"]) == 1
    assert all(r[0] in (200, 409, 401) for r in results)
    for old in (mail_session, tg_session, sibling):
        expect(401, "account", session=old)
    expect(401, contact + "merge", command, initial)
    restored = account(email)[1]
    assert buyer(restored) == buyer(telegram(person))
    assert buyer(restored)["accountId"] == tg_id and buyer(restored)["email"] == email
    assert (
        sql("SELECT count(*) FROM identity.account_merge WHERE source_id=:'id'", id=mail_id) == "1"
    )
    assert sql(
        """SELECT count(*)=1 AND bool_and(account_id=:'chat' AND source='video'
             AND joined_at<now()-interval '36 hours' AND stopped_at IS NOT NULL)
           FROM commerce_club_waitlist WHERE account_id IN (:'mail',:'chat')""",
        mail=mail_id,
        chat=tg_id,
    ) == "t"
    if from_email:
        assert expect(200, "courses/news-preference", session=restored)[1] == dict(enabled=False)
        removal = expect(200, contact + "begin", dict(kind="unlink", current="email"), restored)[1]
        unlink = dict(id=removal["id"], code=code(email, "Отвязка Telegram"))
        assert expect(200, contact + "current", unlink, restored)[1]["state"] == "done"
        another = person + 40
        final_id = buyer(telegram(another))["accountId"]
        repeat = review(add_telegram(email, restored, another), email, another)
        assert expect(200, contact + "merge", repeat, restored)[1]["state"] == "merged"
        current = telegram(another)
        assert buyer(current)["accountId"] == final_id
        for route in ["courses/news-preference", "courses/live/preferences/announcements"]:
            assert expect(200, route, session=current)[1] == dict(enabled=False), route
            expect(200, route, {"enabled": True}, current)
            assert expect(200, route, session=current)[1] == dict(enabled=True)
        print("PASS: repeat account merge preserved imported opt-out until explicit choice")
    print("PASS: reviewed both contacts, merged one empty duplicate and revoked all old sessions")


confirm_occupied_telegram(user + 17)
combine_empty(user + 3, True)
combine_empty(user + 4, False)


def refunded_before_issue(person):
    email, mail = account()
    chat = telegram(person)
    source = buyer(mail)["accountId"]
    dest = buyer(chat)["accountId"]
    order = sql("""
      WITH o AS (INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
        VALUES(gen_random_uuid(),:'id',:'email',gen_random_uuid(),'Курс',12500,'RUB','[]') RETURNING id),
      a AS (INSERT INTO commerce_attempts(order_id,connection,method,status,external_id)
        SELECT id,'test','test-once','refunded',id::text FROM o RETURNING id,order_id,external_id),
      m AS (INSERT INTO commerce_payments(connection,external_id,attempt_id,amount)
        SELECT 'test',external_id,id,12500 FROM a),
      f AS (INSERT INTO commerce_refunds(connection,external_id,attempt_id,status,requested_at,confirmed_at)
        SELECT 'test',external_id,id,'confirmed',now(),now() FROM a),
      p AS (INSERT INTO commerce_purchases(order_id,paid_attempt,issued,revoked_at,mail_state)
        SELECT order_id,id,false,now(),'skipped' FROM a RETURNING order_id)
      SELECT order_id FROM p""", id=source, email=email)
    command = review(add_address(chat, person, email), email, person)
    expect(200, contact + "merge", command, chat)
    assert sql("""SELECT o.account_id=:'dest' AND NOT p.issued AND p.revoked_at IS NOT NULL
      AND NOT EXISTS(SELECT FROM access_purchase_rights WHERE purchase_id=o.id)
      FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id WHERE o.id=:'key'""",
      dest=dest, key=order) == "t"


refunded_before_issue(user + 23)


def late_start(person):
    email, mail = account()
    chat = telegram(person)
    source = buyer(mail)["accountId"]
    command = review(add_address(chat, person, email), email, person)
    expect(200, contact + "merge", command, chat)
    output(
        "docker",
        "exec",
        status["project"] + "-api-1",
        "node",
        "--input-type=module",
        "-e",
        """import {recordVisit} from './dist/apps/server/modules/activity/index.js';
         const [account,course,lesson]=process.argv.slice(1);
         await recordVisit('lesson.opened',{account,course,lesson},[course]);""",
        source,
        str(uuid4()),
        str(uuid4()),
    )
    assert (
        sql("SELECT count(*) FROM activity.club_course_start WHERE subject=:'id'", id=source) == "0"
    )
    print("PASS: an obsolete request cannot leave the first visit on the retired account")


def member_report(person):
    email, mail = account()
    chat = telegram(person)
    source, dest = buyer(mail)["accountId"], buyer(chat)["accountId"]

    def totals():
        view = expect(200, "events/report", session=author)[1]
        return tuple(
            sum(c[key] for c in view["cohorts"]) for key in ["buyers", "active", "repeatBuyers"]
        )

    def purchase(subject):
        key = str(uuid4())
        sql(
            """SELECT activity.append('checkout.started',gen_random_uuid()::text,
                jsonb_build_object('account',:'id','order',:'key'));
            SELECT activity.append('purchase.confirmed',:'key',
             jsonb_build_object('account',:'id','order',:'key','targets','[{"kind":"club"}]'::jsonb))""",
            id=subject,
            key=key,
        )
        return key

    previous = totals()
    sql(
        """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
            VALUES (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',NULL)""",
        id=source,
    )
    entry = sql(
        """SELECT objects->>'contact' FROM activity.event
             WHERE kind='account.linked' AND objects->>'account'=:'id' ORDER BY cursor DESC LIMIT 1""",
        id=dest,
    )
    assert entry
    sql(
        """SELECT activity.append('bot.entered',gen_random_uuid()::text,
          jsonb_build_object('contact',:'entry','source','test-video'))""",
        entry=entry,
    )

    def sale(order):
        return next(
            r
            for r in expect(200, "events/report", session=author)[1]["orders"]
            if r["order"] == order
        )

    original = purchase(source)
    assert sale(original) == dict(order=original, first=None, last=None)
    before = totals()
    assert before == (previous[0] + 1, previous[1] + 1, previous[2])
    command = review(add_address(chat, person, email), email, person)
    expect(200, contact + "merge", command, chat)
    assert totals() == before
    assert sale(original) == dict(order=original, first=None, last=None)
    second = purchase(dest)
    assert sale(second) == dict(order=second, first="test-video", last="test-video")
    assert totals() == (before[0], before[1], before[2] + 1)
    assert (
        sql("SELECT objects->>'account' FROM activity.event WHERE fact_key=:'key'", key=original)
        == source
    )
    print(
        "PASS: the report retains one active buyer and a repeat payment without rewriting the journal"
    )


def archived_lesson(person):
    email, mail = account()
    chat = telegram(person)
    source, dest = buyer(mail)["accountId"], buyer(chat)["accountId"]
    course = expect(200, "courses", dict(action="create", title="Свет в полдень"), author)[1]["id"]
    lesson = expect(
        200,
        "courses",
        dict(
            action="addLesson",
            courseId=course,
            version=1,
            title="Резкая тень",
            text="Меняем точку съёмки",
            publish=True,
        ),
        author,
    )[1]["materialId"]
    expect(200, "courses", dict(action="publishProgramme", courseId=course, version=2), author)
    expect(200, "courses/club", dict(action="include", kind="course", id=course), author)
    sql(
        """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
              VALUES (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',NULL)""",
        id=source,
    )
    route = f"courses/{course}/lessons/{lesson}"
    expect(200, route, session=mail)
    expect(200, route + "/progress", dict(completed=True), mail)
    expect(200, "courses/club", dict(action="archive", kind="course", id=course), author)
    expect(403, route, session=chat)
    assert expect(200, route, session=mail)[1]["completed"]
    first = sql(
        "SELECT started_at FROM activity.club_course_start WHERE subject=:'id' AND course=:'course'",
        id=source,
        course=course,
    )
    assert first
    # A later start must not hide proof of opening before the archive cutoff.
    sql(
        """INSERT INTO activity.club_course_start(subject,course,started_at) VALUES (:'id',:'course',now())""",
        id=dest,
        course=course,
    )
    before = expect(200, "support", dict(action="student", accountId=source), author)[1]["history"]
    command = review(add_telegram(email, mail, person), email, person)
    assert expect(200, contact + "merge", command, mail)[1]["state"] == "merged"
    restored = telegram(person)
    assert expect(200, route, session=restored)[1]["completed"]
    assert (
        sql(
            "SELECT started_at FROM activity.club_course_start WHERE subject=:'id' AND course=:'course'",
            id=dest,
            course=course,
        )
        == first
    )
    after = expect(200, "support", dict(action="student", accountId=dest), author)[1]["history"]
    assert any(e["kind"] == "lesson.opened" for e in before)
    assert all(e in after for e in before if e["kind"] == "lesson.opened")
    print("PASS: preserved the earliest club course start and original activity history")


def combined_waitlist(person):
    path = "commerce/club-enrollment"
    waitlist = "commerce/club-waitlist"
    current = expect(200, path, session=author)[1]

    def save(mode, window=None):
        revision = expect(200, path, session=author)[1]["revision"]
        return expect(200, path, dict(mode=mode, window=window, revision=revision), author)[1]

    try:
        enrollment = save("waitlist")
        join = dict(action="join", revision=enrollment["revision"])
        for index, variant in enumerate(("one", "both", "member")):
            email, mail = account()
            person_id = person + index
            chat = telegram(person_id)
            source, dest = buyer(mail)["accountId"], buyer(chat)["accountId"]
            expect(200, waitlist, join, mail)
            first_joined = sql(
                "SELECT joined_at FROM commerce_club_waitlist WHERE account_id=:'id'", id=source
            )
            if variant == "both":
                expect(200, waitlist, join, chat)
            if variant == "member":
                sql(
                    """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
                       VALUES (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',NULL)""",
                    id=dest,
                )
            command = review(add_address(chat, person_id, email), email, person_id)
            assert expect(200, contact + "merge", command, chat)[1]["state"] == "merged"
            waiting = sql(
                """SELECT account_id FROM commerce_club_waitlist WHERE account_id IN (:'left',:'right')""",
                left=source,
                right=dest,
            )
            assert waiting == ("" if variant == "member" else dest)
            if variant != "member":
                assert (
                    sql(
                        "SELECT joined_at FROM commerce_club_waitlist WHERE account_id=:'id'",
                        id=dest,
                    )
                    == first_joined
                )
            assert expect(200, waitlist, dict(action="leave"), telegram(person_id))[1] == {
                "waiting": False
            }
        assert expect(200, path, session=author)[1]["waiting"] == current["waiting"]
    finally:
        save(current["mode"], current["window"])
    print("PASS: combined one or two waitlist entries and removed a member's obsolete request")


def obsolete_checkout(person):
    email, mail = account()
    chat = telegram(person)
    course = dict(kind="course", id=str(uuid4()), title="Форма и цвет", days=None)
    offer = publish_test_offer(dict(title="Форма и цвет", amount=17000, parts=[course]), author)
    request = dict(id=str(uuid4()), offer=offer["id"])
    command = review(add_address(chat, person, email), email, person)
    with ThreadPoolExecutor(1) as pool:
        with hold_catalog():
            stale = pool.submit(api, "commerce/orders", request, mail)
            waiting_for_catalog()
            assert expect(200, contact + "merge", command, chat)[1]["state"] == "merged"
        assert stale.result()[0] in (401, 404, 409)
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=request["id"]) == "0"
    print("PASS: an old request cannot create an orphaned order after a confirmed merge")


def combine_purchases(person):
    email, mail = account()
    chat = telegram(person)
    verify = purchase_history(author, email, mail, chat)
    source, dest = buyer(mail)["accountId"], buyer(chat)["accountId"]
    shared, first, second = [str(uuid4()) for _ in range(3)]
    sql("""INSERT INTO learning_resource_bookmarks(account_id,resource_id) VALUES
        (:'src',:'shared'),(:'dest',:'shared'),(:'src',:'a'),(:'dest',:'b')""",
        src=source, dest=dest, shared=shared, a=first, b=second)
    result = add_address(chat, person, email)
    command = review(result, email, person)
    preview = result["preview"]
    assert preview["purchases"] == preview["payments"] == 2, preview["purchases"]
    assert preview["rights"] == 3 and preview["lessons"] == 2 and preview["bookmarks"] == 5
    assert expect(200, contact + "merge", command, chat)[1]["state"] == "merged"
    verify(telegram(person))
    def bookmarks(account_id):
        return set(sql("SELECT resource_id FROM learning_resource_bookmarks WHERE account_id=:'id'",
                       id=account_id).splitlines())
    assert bookmarks(buyer(telegram(person))["accountId"]) == {shared, first, second}
    assert not bookmarks(source)
    print(
        "PASS: combined independent rights, payments, progress and bookmarks without a repeat charge"
    )


output(*operator, "grant", data=owner_email)
try:
    member_report(user + 19)
    late_start(user + 20)
    archived_lesson(user + 14)
    combined_waitlist(user + 11)
    obsolete_checkout(user + 10)
    combine_purchases(user + 5)
finally:
    output(*operator, "revoke", data=owner_email)


def conflicts(person):
    email, mail = account()
    chat = telegram(person)
    before = [buyer(mail), buyer(chat)]

    def snapshot():
        return [buyer(mail), buyer(chat)]

    request = add_address(chat, person, email)
    consent = review(request, email, person)
    expect(200, contact + "cancel", dict(id=consent["id"]), chat)
    expect(409, contact + "merge", consent, chat)
    assert snapshot() == before
    request = add_telegram(email, mail, person)
    consent = review(request, email, person)
    sql(
        "UPDATE identity.contact_change SET expires=now()-interval '1 second' WHERE id=:'id'",
        id=consent["id"],
    )
    expect(409, contact + "merge", consent, mail)
    assert snapshot() == before
    address = f"contact-changed-{uuid4().hex}@example.test"
    request = add_address(chat, person, email)
    consent = review(request, email, person)
    # A legitimate destination change while the dialog is open must invalidate the review.
    assert add_address(chat, person, address)["state"] == "done"
    expect(409, contact + "merge", consent, chat)
    assert buyer(mail) == before[0] and buyer(chat) == dict(before[1], email=address)
    print("PASS: cancellation, timeout and a replaced contact cannot move data")


def author_conflict(person):
    email, mail = account()
    chat = telegram(person)
    original = buyer(chat)
    request = add_telegram(email, mail, person)
    consent = review(request, email, person)
    output(*operator, "grant", data=email)
    try:
        assert expect(409, contact + "merge", consent, mail)[1] == {"error": "conflict"}
        assert buyer(mail)["role"] == "author" and buyer(chat) == original
    finally:
        output(*operator, "revoke", data=email)
    print("PASS: a role change after review cannot transfer an author account")


def unresolved_renewal(person, conflict):
    email, mail = account()
    chat = telegram(person)
    before = [buyer(mail), buyer(chat)]
    left, right = [account["accountId"] for account in before]
    sql(
        """
      WITH owners(account) AS (VALUES(:'first'),(:'second')),
      origins AS (INSERT INTO commerce_orders (id,account_id,email,offer_id,title,amount,currency,parts)
        SELECT gen_random_uuid(),account,'buyer@example.test',gen_random_uuid(),'Клуб',10000,'RUB','[{"kind":"club"}]'
        FROM owners RETURNING id,account_id),
      parents AS (INSERT INTO commerce_attempts (order_id,connection,method,status)
        SELECT id,'tbank','card-parent','paid' FROM origins RETURNING id,order_id)
      INSERT INTO commerce_club_consents (parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
        SELECT p.id,o.account_id,'synthetic36',10000,current_date,
         CASE WHEN o.account_id=:'first' THEN 'active' ELSE 'cancelled' END,now()+interval '30 days'
        FROM origins o JOIN parents p ON p.order_id=o.id
    """,
        first=left,
        second=right,
    )
    consent = review(add_address(chat, person, email), email, person)
    if conflict == "charging":
        sql(
            """
        WITH payment AS (INSERT INTO commerce_attempts (order_id,connection,method,status)
          SELECT id,'tbank','card-renewal','pending' FROM commerce_orders WHERE account_id=:'id'
          RETURNING id)
        INSERT INTO commerce_club_renewals(parent_attempt, due, attempt_id,stage)
          SELECT s.parent_attempt,now(),p.id,'charging' FROM commerce_club_consents s CROSS JOIN payment p
          WHERE s.account_id=:'id'
        """,
            id=right,
        )
    elif conflict == "scheduled":
        sql(
            """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,starts_at,expires_at)
             VALUES (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',now()+interval '1 day',now()+interval '8 days')""",
            id=right,
        )
    else:
        sql(
            """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
              VALUES (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',now()+interval '1 year')""",
            id=right,
        )
    expect(409, contact + "merge", consent, chat)
    assert add_address(chat, person, email, expected=409) == {"error": "conflict"}
    assert [buyer(mail), buyer(chat)] == before
    print("PASS: rejected a stale review and new merge before a conflicting renewal", conflict)


def verify_conflicting_renewals(person, unknown_card=False):
    email, mail = account()
    chat = telegram(person)
    before = [buyer(mail), buyer(chat)]
    settings = sql(
        """
        WITH owners(account) AS (VALUES(:'first'),(:'second')),
        orders AS (INSERT INTO commerce_orders (id,account_id,email,offer_id,title,amount,currency,parts)
          SELECT gen_random_uuid(),account,'buyer@example.test',gen_random_uuid(),'Клуб',10000,'RUB','[]' FROM owners
          RETURNING id,account_id),
        payments AS (INSERT INTO commerce_attempts (order_id,connection,method,status)
          SELECT id,'tbank','card-parent','paid' FROM orders RETURNING id,order_id)
        INSERT INTO commerce_club_consents (parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
          SELECT p.id,o.account_id,'synthetic36',10000,current_date,'active',now()+interval '30 days'
            FROM orders o JOIN payments p ON p.order_id=o.id RETURNING state
        """,
        first=before[0]["accountId"],
        second=before[1]["accountId"],
    )
    assert settings.splitlines() == ["active", "active"]

    def subscriptions():
        return [expect(200, "commerce/subscription", session=x)[1] for x in (mail, chat)]

    unchanged = subscriptions()
    assert add_address(chat, person, email, expected=409) == {"error": "conflict"}
    assert [buyer(mail), buyer(chat)] == before and subscriptions() == unchanged
    assert (
        sql(
            """SELECT count(*) FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id
        WHERE o.account_id IN (:'first',:'second')""",
            first=before[0]["accountId"],
            second=before[1]["accountId"],
        )
        == "2"
    )
    print("PASS: conflicting renewals left both buyers untouched with no new attempt")

    # A resolved, newer cancellation on the second account must never hide
    # a still active agreement, and the quoted amount must remain unchanged.
    sql(
        """UPDATE commerce_club_consents SET state='cancelled',agreed_on=agreed_on+interval '1 second',
           stopped_at=now() WHERE account_id=:'id'""",
        id=before[1]["accountId"],
    )
    if unknown_card:
        # The two mandates have unrelated RebillIds but no comparable CardId.
        # Combining their owners would make the active mandate prohibited.
        sql("""UPDATE commerce_club_consents SET rebill_id=parent_attempt::text
              WHERE account_id IN (:'first',:'second')""", first=before[0]["accountId"],
            second=before[1]["accountId"])
        consent = review(add_telegram(email, mail, person), email, person)
        with ThreadPoolExecutor(2) as pool:
            with hold_lock("LOCK TABLE commerce_card_refusals IN SHARE MODE"):
                refusal = pool.submit(expect,200,"commerce/subscription/refuse",dict(id=unchanged[1]["id"]),chat)
                wait(lambda: sql("""SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted
                    AND relation='commerce_card_refusals'::regclass)""") == "t")
                merge = pool.submit(expect,409,contact+"merge",consent,mail)
                wait(lambda: sql("""SELECT EXISTS (SELECT FROM pg_stat_activity
                    WHERE wait_event_type='Lock' AND (query LIKE '%commerce_club_consents%'
                       OR query LIKE '%pg_advisory_xact_lock_shared(159,2)%'))""") == "t")
            assert refusal.result(timeout=8)[1]["prohibited"]
            assert merge.result(timeout=8)[1] == {"error": "conflict"}
        assert add_address(chat, person, email, expected=409) == {"error": "conflict"}
        assert [buyer(mail), buyer(chat)] == before
        assert subscriptions()[0] == unchanged[0]
        print("PASS: joining accounts cannot silently disable or reactivate a disputed payment method")
        return
    preview = add_telegram(email, mail, person)
    command = review(preview, email, person)
    assert preview["preview"]["renewals"] == 1
    sql(
        "UPDATE commerce_club_consents SET amount=amount+100 WHERE account_id=:'id'",
        id=before[0]["accountId"],
    )
    assert expect(409, contact + "merge", command, mail)[1] == {"error": "conflict"}
    assert [buyer(mail), buyer(chat)] == before
    consent = review(add_telegram(email, mail, person), email, person)
    active = subscriptions()[0]
    assert active["state"] == "active"
    assert expect(200, contact + "merge", consent, mail)[1]["state"] == "merged"
    restored = telegram(person)
    assert expect(200, "commerce/subscription", session=restored)[1] == active
    assert len(expect(200, "commerce/orders", session=restored)[1]) == 2
    print("PASS: an active renewal stays visible after joining a more recent cancellation")


conflicts(user + 6)
author_conflict(user + 7)
verify_conflicting_renewals(user + 8)
verify_conflicting_renewals(user + 22, unknown_card=True)
unresolved_renewal(user + 15, "charging")
unresolved_renewal(user + 16, "prepaid")
unresolved_renewal(user + 21, "scheduled")


def manual_basis_and_preferences(person):
    email, mail = account()
    chat = telegram(person)
    source = buyer(mail)["accountId"]
    dest = buyer(chat)["accountId"]
    course = str(uuid4())
    offer = publish_test_offer(
        dict(
            title="Работа с цветом",
            amount=17000,
            parts=[dict(kind="course", id=course, title="Цвет", days=None)],
        ),
        author,
    )["id"]
    request = dict(
        action="previewGrant",
        offer=offer,
        recipients=dict(list=[source]),
        days=None,
        startsAt="2026-03-01T10:00:00.000Z",
        reason="Для наблюдений",
    )
    token = expect(200, "support", request, author)[1]["token"]
    grant = dict(request, action="applyGrant", token=token, idempotencyKey=str(uuid4()))
    basis = expect(200, "support", grant, author)[1]["issued"][0]["basis"]

    def student(account_id):
        return expect(200, "support", dict(action="student", accountId=account_id), author)[1]

    history = student(source)["changes"]
    assert len(history) == 1 and history[0]["basis"] == basis
    sql(
        """INSERT INTO funnels.news_preference VALUES (:'left',false),(:'right',true);
           INSERT INTO funnels.live_preference VALUES (:'left','reminders',false),(:'right','reminders',true);""",
        left=source,
        right=dest,
    )
    expect(200, "workshop", dict(action="wait", notices=False, marketing=False), mail)
    expect(200, "workshop", dict(action="wait", notices=True, marketing=True), chat)
    result = add_telegram(email, mail, person)
    command = review(result, email, person)
    assert result["preview"]["rights"] == 1
    assert expect(200, contact + "merge", command, mail)[1]["state"] == "merged"
    restored = account(email)[1]
    assert buyer(restored)["accountId"] == dest
    assert (
        sql(
            """SELECT (SELECT NOT enabled FROM funnels.news_preference WHERE account_id=:'right'),
        (SELECT NOT enabled FROM funnels.live_preference WHERE account_id=:'right' AND category='reminders'),
        (SELECT NOT notices AND NOT marketing FROM funnels.workshop_waitlist WHERE subject=:'right'),
        (SELECT count(*) FROM funnels.workshop_waitlist WHERE subject=:'left')""",
            left=source,
            right=dest,
        )
        == "t|t|t|0"
    )
    # The two original views may each still be submitting a preference.
    output(
        "docker",
        "exec",
        status["project"] + "-api-1",
        "node",
        "--input-type=module",
        "-e",
        """import {optionalNews, liveSetting} from './dist/apps/server/modules/funnels/index.js';
         await optionalNews(process.argv[1],false);
         await liveSetting(process.argv[1],'reminders',false);""",
        source,
    )
    assert (
        sql(
            """SELECT (SELECT count(*) FROM funnels.news_preference WHERE account_id=:'id'),
               (SELECT count(*) FROM funnels.live_preference WHERE account_id=:'id')""",
            id=source,
        )
        == "0|0"
    )
    assert student(dest)["changes"] == history
    assert expect(200, "support", grant, author)[1]["issued"][0]["basis"] == basis
    assert (
        sql(
            "SELECT count(*) FROM access_purchase_rights WHERE account_id=:'right' AND purchase_id=:'basis'",
            right=dest,
            basis=basis,
        )
        == "1"
    )
    print("PASS: preserved the manual grant, its history and notification opt-outs")


output(*operator, "grant", data=owner_email)
try:
    manual_basis_and_preferences(user + 9)
finally:
    output(*operator, "revoke", data=owner_email)

report_passed(
    147,
    "combine-accounts.json",
    [
        "Добровольная привязка свободного контакта в обоих порядках. Потеря единственного Telegram до покупки и восстановление после независимой проверки.",
        "Освобождённый контакт отклонил старое подтверждение. Пустой дубль объединён в обоих направлениях, в гонке прошло одно согласие. Отозваны все прежние сеансы.",
        "Две покупки и два платежа сохранились. Повтор уведомления не добавил списаний. Сохранены два пройденных урока, две закладки, позиция 23,5 секунды, начатый архивный курс и его история. В отчёте один участник и повторная оплата.",
        "Устаревший запрос не создал заказ, отметку или закладку в прежнем кабинете. Отмена, истечение, подмена и изменение роли остановили объединение.",
        "Два автопродления, платёж на сверке и пересечения с предоплатой или подарком оставили кабинеты раздельными. Действующее продление видно после присоединения отменённого. Сохранены ручная выдача, её история и отказы от уведомлений. Две записи в лист ожидания сведены к одной. У действующего участника заявок нет.",
    ],
)
