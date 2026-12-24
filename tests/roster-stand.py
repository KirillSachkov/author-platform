"""Members of the former groups receive the club on their first visit. Synthetic data only."""

from copy import deepcopy
import json
import subprocess
from uuid import uuid4

from community_purchase import start_provider_state, wait
from controlled_evidence import report_passed
from identity_fixture import (
    account, begin, cookie, decide, expect, prefix, sql, start, status, update, user,
)

server = status["project"] + "-api-1"
club = "00000000-0000-4000-8000-000000000040"
day = "2024-02-29T12:00:00.000Z"
welcome = "Доступ к клубу открыт навсегда."
(imported, member, graduate, monthly, both, refunded, late, stranger, direct, mailed, payer) = range(
    user, user + 11
)


def operate(program, value, error=None):
    result = subprocess.run(
        ["docker", "exec", "-i", server, "node", f"dist/apps/server/{program}.js"],
        input=json.dumps(value), capture_output=True, text=True, timeout=40,
    )
    if error:
        assert result.returncode and result.stderr.strip() == error, result.stderr[:110]
        assert not result.stdout
        return None
    assert result.returncode == 0 and not result.stderr, result.stderr[:110]
    return json.loads(result.stdout)


def apply(program, field, value):
    plan = operate(program, {"action": "preview", field: value})
    operate(program, {"action": "apply", field: value, "confirmation": "0" * 64},
            "transfer_confirmation_changed")
    return operate(program, {"action": "apply", field: value, "confirmation": plan["confirmation"]})


def rights(person):
    return sql(
        """SELECT count(DISTINCT u.id),count(r.*) FILTER(WHERE r.kind='club' AND r.expires_at IS NULL),
             count(r.*) FILTER(WHERE r.kind='community' AND r.target_id=:'club')
           FROM identity.telegram_link l JOIN identity."user" u ON u.id=l.account_id
           LEFT JOIN access_purchase_rights r ON r.account_id=u.id AND r.revoked_at IS NULL
           WHERE l.telegram_id=:'person'""", person=person, club=club)


def sign_in(person):
    proof, token = begin("login")
    assert start(person, token)["purpose"] == "login"
    decide(person, proof)
    return cookie(expect(200, prefix + "complete", proof)[0])


def text(person, command="/start"):
    return update(person, command)["text"]


roster = dict(
    schema=1, revision=1, cutover=day,
    groups=[
        dict(kind="community", chat="-1003802",
             members=[str(p) for p in (imported, member, monthly, both, refunded, direct, mailed, payer)]),
        dict(kind="course", chat="-1003900", members=[str(p) for p in (graduate, both)]),
    ],
    monthly=[str(monthly), str(both)],
    refused=[dict(telegram=str(refunded), reason="refund")],
)
# Nothing changes for a visitor until the owner applies the list.
assert welcome not in text(stranger)
operate("roster", dict(action="preview", roster=roster), "transfer_required_first")

snapshot = dict(
    schema=1, series=str(uuid4()), revision=1, asOf=day,
    directory=dict(
        issuer="https://login.example.test", oldBot="800001", newBot="controlled",
        accounts=[dict(id="first", ref="cabinet-first", state="active")],
        logins=[dict(account="first", issuer="https://login.example.test", subject="s-1",
                     telegram=str(imported))],
        links=[], contacts=[],
    ),
    entitlements=dict(
        original="legacy", cutover=day, subscriptions=[], payments=[],
        rights=[dict(id="hand", account="first", kind="course", target="legacy", basis="manual",
                     startsAt="2024-02-01T10:00:00.000Z", expiresAt=None, revokedAt=None)],
    ),
    destinations=dict(courses=[], materials=[], recordings=[], communities=[],
                      club=[dict(target=club, chat="-1003802")]),
    progress=[],
)
apply("transfer", "snapshot", snapshot)
wrong = deepcopy(roster)
wrong["groups"][0]["chat"] = "-1003801"
operate("roster", dict(action="preview", roster=wrong), "wrong_transfer_chat")
plan = apply("roster", "roster", roster)
assert plan["eligible"] == 6 and plan["review"] == [str(both)]
assert plan["excluded"] == {"monthly": 1, "monthly-in-course": 1, "refund": 1}
start_provider_state(dict(members={f"-1003802:{late}": "member"}, events=[]))

# One visit opens everything, whichever entry a person uses. A repeat adds nothing.
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
assert text(graduate, "/start transfer").startswith(welcome) and rights(graduate) == "1|1|1"
assert text(imported).startswith(welcome) and rights(imported) == "1|1|1"
session = sign_in(member)
rooms = expect(200, "community/club", session=session)[1]["rows"]
assert [room["id"] for room in rooms] == [club]
assert rights(member) == "1|1|1"

# A visitor who starts on the website receives the place with the sign-in.
sign_in(direct)
assert rights(direct) == "1|1|1"
# A person with an e-mail cabinet keeps that cabinet when they link Telegram.
address, mail_session = account()
proof, token = begin("link", mail_session)
start(mailed, token)
decide(mailed, proof)
expect(200, prefix + "complete", proof, mail_session)
assert rights(mailed) == "1|1|1"
assert expect(200, "account", session=mail_session)[1]["email"] == address

# Monthly payers, refunds, strangers and those who joined later receive nothing.
for person in (monthly, both, refunded, stranger, late):
    assert welcome not in text(person), person
    assert rights(person) == "0|0|0"
sign_in(late)
assert rights(late) == "1|0|0"


def reviewed():
    rows = operate("roster", dict(action="status"))["review"]
    return {row["telegram"]: row["reason"] for row in rows}


wait(lambda: str(late) in reviewed())
assert reviewed() == {str(monthly): "monthly", str(both): "monthly-in-course",
                      str(refunded): "refund", str(late): "unlisted"}

# An unfinished club payment is settled first. Then the same command works.
sign_in_payer = str(uuid4())
sql("""INSERT INTO identity."user"(id,name,"createdAt","updatedAt") VALUES(:'id','',now(),now());
       INSERT INTO identity.telegram_link(bot,telegram_id,account_id) VALUES('controlled',:'person',:'id')""",
    id=sign_in_payer, person=payer)
order = str(uuid4())
sql("""INSERT INTO commerce_orders (id,account_id,receipt_contact,offer_id,title,amount,currency,parts)
       VALUES(:'oid',:'id','receipt@example.test',gen_random_uuid(),'Клуб',19500,'RUB',
       jsonb_build_array(jsonb_build_object('kind','club','id',:'club'::text,'title','Клуб','months',NULL,'days',NULL)));
       INSERT INTO commerce_attempts(order_id,connection,method,status,payment_url,checked_at,external_id,discovered,receipt_contact)
       VALUES(:'oid','test','test-once','pending','https://bank.example.test/checkout',
              now()+interval '1 day',:'ref',ARRAY[:'ref'],'receipt@example.test')""",
    oid=order, ref=uuid4().hex, id=sign_in_payer, club=club)
assert welcome not in text(payer) and rights(payer) == "1|0|0"
assert reviewed()[str(payer)] == "active-billing"
sql("DELETE FROM commerce_attempts WHERE order_id=:'o'; DELETE FROM commerce_orders WHERE id=:'o'", o=order)
assert text(payer).startswith(welcome) and rights(payer) == "1|1|1"
assert str(payer) not in reviewed()

# The owner corrects the list. The day of the move stays, and nobody loses received access.
shifted = dict(deepcopy(roster), revision=2, cutover="2024-03-01T12:00:00.000Z")
operate("roster", dict(action="preview", roster=shifted), "stale_roster")
corrected = dict(deepcopy(roster), revision=2)
corrected["monthly"] = [str(monthly)]
corrected["groups"][0]["members"].remove(str(member))
correction = apply("roster", "roster", corrected)
assert correction["added"] == [str(both)] and correction["alreadyClaimed"] == [str(member)]
assert text(both).startswith(welcome) and rights(both) == "1|1|1"
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
operate("roster", dict(action="preview", roster=roster), "stale_roster")
assert operate("roster", dict(action="status"))["claimed"] == 7
report_passed(
    244,
    "roster.json",
    [
        "Участник клуба, выпускник курса и перенесённый ученик получили одно бессрочное членство после первой команды. Повтор ничего не добавил.",
        "Вход с сайта и привязка Telegram к кабинету с почтой открыли тот же доступ.",
        "Помесячные подписчики, возврат, посторонний и вступивший позже доступа не получили. Участник вне списка попал на разбор.",
        "Незавершённая оплата клуба остановила выдачу до сверки.",
        "Исправление списка не сдвинуло дату переезда и не отняло полученный доступ.",
    ],
)
