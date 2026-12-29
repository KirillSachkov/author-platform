"""Members of the former groups receive the club on their first visit. Synthetic data only."""

from copy import deepcopy
import json
import subprocess
import time
from uuid import uuid4

from community_purchase import patch_provider_state, start_provider_state
from controlled_evidence import report_passed
from identity_fixture import (
    account, begin, cookie, decide, expect, prefix, sql, start, status, update, user,
)
from moved_member_fixture import finished_transfer, moved_buyer, moved_club

server = status["project"] + "-api-1"
club = "00000000-0000-4000-8000-000000000040"
day = "2024-02-29T12:00:00.000Z"
welcome = "Доступ к клубу открыт навсегда."
(imported, member, graduate, monthly, both, refunded, late, stranger, direct, mailed, payer,
 victim, revoked, guest, robbed, lapsed, unknown, alumnus, joined, unseen, expelled, queued, twice, returned, missed) = range(user, user + 25)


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


def apply(program, **values):
    plan = operate(program, dict(action="preview", **values))
    operate(program, dict(action="apply", confirmation="0" * 64, **values),
            "transfer_confirmation_changed")
    return operate(program, dict(action="apply", confirmation=plan["confirmation"], **values))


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


def free_club(session):
    """What the page of a club offer says before the payment."""
    return expect(200, f"commerce/offers/{offer}?enrollment=1&plans=3", session=session)[1].get("freeClub")


def text(person, command="/start"):
    return update(person, command)["text"]


def grant(name, owner, ended=None):
    return dict(id=name, account=owner, kind="course", target="legacy", basis="manual",
                startsAt="2024-02-01T10:00:00.000Z", expiresAt=None, revokedAt=ended)


roster = dict(
    schema=1, revision=1, cutover=day,
    groups=[
        dict(kind="community", chat="-1003802",
             members=[str(p) for p in (imported, member, monthly, both, refunded, direct, mailed, payer, victim, revoked, guest, robbed, lapsed)]),
        dict(kind="course", chat="-1003900", members=[str(p) for p in (graduate, both)]),
    ],
    monthly=[str(monthly), str(both)],
    refused=[dict(telegram=str(refunded), reason="refund")],
)
offer = str(uuid4())
sql("""INSERT INTO commerce_offers(id,title,amount,currency,parts) VALUES(:'o','Клуб',19500,'RUB',
       jsonb_build_array(jsonb_build_object('kind','club','id',:'club'::text,'title','Клуб','months',3,'days',NULL)))""",
    o=offer, club=club)
# The page of an offer opens only while its term is on sale.
sql("UPDATE commerce_club_sales SET quarter=true")
# Nothing changes for a visitor until the owner applies the list.
assert welcome not in text(stranger)

snapshot = dict(
    schema=1, series=str(uuid4()), revision=1, asOf=day,
    directory=dict(
        issuer="https://login.example.test", oldBot="800001", newBot="controlled",
        accounts=[dict(id=name, ref="cabinet-" + name, state="active")
                  for name in ("first", "revoked", "guest")],
        logins=[dict(account=name, issuer="https://login.example.test", subject="s-" + name,
                     telegram=str(person))
                for name, person in [("first", imported), ("revoked", revoked), ("guest", guest)]],
        links=[], contacts=[],
    ),
    entitlements=dict(
        original="legacy", cutover=day, subscriptions=[], payments=[],
        rights=[grant("hand", "first"), grant("taken", "revoked", "2024-02-10T10:00:00.000Z")],
    ),
    destinations=dict(courses=[], materials=[], recordings=[], communities=[],
                      club=[dict(target=club, chat="-1003802")]),
    progress=[],
)
start_provider_state(dict(members={}, events=[], noAdmin=True))
groups = dict(action="watch", chats=["-1003802", "-1003900"])
operate("roster", groups, "transfer_groups_unseen")
patch_provider_state(noAdmin=False)
operate("roster", dict(action="preview", roster=roster, snapshot=snapshot), "transfer_required_first")
finished_transfer(snapshot)
moved_club(moved_buyer(imported), day)
for person in (revoked, guest):
    moved_buyer(person)
stale = dict(deepcopy(snapshot), series=str(uuid4()))
operate("roster", dict(action="preview", roster=roster, snapshot=stale), "transfer_snapshot_changed")
wrong = deepcopy(roster)
wrong["groups"][0]["chat"] = "-1003801"
operate("roster", dict(action="preview", roster=wrong, snapshot=snapshot), "wrong_transfer_chat")
# Joins must be recorded since before the day of the move.
draft = dict(action="preview", roster=roster, snapshot=snapshot)
assert len(operate("roster", draft)["unproven"]) == 2
assert len(operate("roster", groups)["groups"]) == 2
assert len(operate("roster", draft)["unproven"]) == 2
sql("UPDATE transfer_roster_groups SET since=:'day'::timestamptz-interval '1 day'", day=day)
assert len(operate("roster", groups)["groups"]) == 2
extra = dict(action="watch", chats=[*groups["chats"], "-1003801"])
operate("roster", extra)
sql("UPDATE transfer_roster_groups SET since=:'day'::timestamptz-interval '1 day'", day=day)
operate("roster", draft, "transfer_group_unlisted")
assert len(operate("roster", groups)["groups"]) == 2
plan = apply("roster", roster=roster, snapshot=snapshot)
assert plan["unseen"] == plan["unproven"] == []
assert plan["eligible"] == 10 and plan["review"] == [str(both)]
assert plan["excluded"] == {"monthly": 1, "monthly-in-course": 1, "refund": 1, "revoked": 1}
start_provider_state(dict(events=[], members={
    f"-1003802:{late}": "member", f"-1003802:{unknown}": "member", f"-1003900:{alumnus}": "administrator",
    f"-1003900:{joined}": "member", f"-1003802:{unseen}": "member", f"-1003802:{refunded}": "member",
    f"-1003900:{expelled}": "kicked", f"-1003802:{queued}": "member",
    f"-1003802:{twice}": "member", f"-1003900:{twice}": "member", f"-1003802:{returned}": "member", f"-1003802:{missed}": "member"}))


def changes(chat, person, before, after, number, date=None, own=False):
    body = dict(updateId=number, own=own, membership=dict(
        chat=dict(id=chat), date=int(time.time()) if date is None else date,
        old_chat_member=dict(status=before, user=dict(id=person)),
        new_chat_member=dict(status=after, user=dict(id=person))))
    script = """const r=await fetch('http://api:8080/internal/community/join',{method:'POST',
      headers:{Authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,'Content-Type':'application/json'},
      body:process.argv[1]});console.log(r.status)"""
    answer = subprocess.run(["docker", "exec", status["project"] + "-telegram-1", "node", "--input-type=module",
                             "-e", script, json.dumps(body)], capture_output=True, text=True, timeout=40)
    assert answer.stdout.strip() == "200", answer.stdout + answer.stderr[:110]


# The bot heard that these two joined after the day of the move, in either group.
changes(-1003802, late, "left", "member", user + 1)
changes(-1003900, joined, "left", "member", user + 2)
# A member whom the list does not name is recognised in the group itself.
assert text(unknown).startswith(welcome) and rights(unknown) == "1|1|1"
assert text(unknown).startswith(welcome) and rights(unknown) == "1|1|1"
assert text(alumnus, "/start transfer").startswith(welcome) and rights(alumnus) == "1|1|1"
# A promotion is not a join. A join from before the day of the move is an old one.
changes(-1003802, returned, "member", "administrator", user + 3)
changes(-1003802, returned, "left", "member", user + 4, 1700000000)
assert text(returned).startswith(welcome) and rights(returned) == "1|1|1"
# The command overtook the join in the queue. The join takes the place back.
assert text(queued).startswith(welcome) and rights(queued) == "1|1|1"
changes(-1003802, queued, "left", "member", user + 5)
changes(-1003802, queued, "left", "member", user + 5)
assert rights(queued) == "1|0|0"
assert welcome not in text(queued) and rights(queued) == "1|0|0"
# An old member of one group keeps the place after joining the other one.
assert text(twice).startswith(welcome)
changes(-1003802, twice, "left", "member", user + 6)
assert text(twice).startswith(welcome) and rights(twice) == "1|1|1"
# Leaving and coming back later changes nothing for somebody who has the place.
changes(-1003900, alumnus, "left", "member", user + 7, int(time.time()) + 3600)
assert text(alumnus).startswith(welcome) and rights(alumnus) == "1|1|1"
# While Telegram does not answer nobody receives a place. The next command works.
patch_provider_state(offline=True)
assert welcome not in text(unseen) and rights(unseen) == "0|0|0"
patch_provider_state(offline=False)
assert text(unseen).startswith(welcome) and rights(unseen) == "1|1|1"

# One visit opens everything, whichever entry a person uses. A repeat adds nothing.
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
assert text(graduate, "/start transfer").startswith(welcome) and rights(graduate) == "1|1|1"
assert text(imported).startswith(welcome) and rights(imported) == "1|2|2"
session = sign_in(member)
rooms = expect(200, "community/club", session=session)[1]["rows"]
assert [room["id"] for room in rooms] == [club]
assert rights(member) == "1|1|1"

# A visitor who starts on the website receives the place with the sign-in.
sign_in(direct)
assert rights(direct) == "1|1|1"
# A person with an e-mail cabinet keeps that cabinet when they link Telegram.
address, mail_session = account()
hint = free_club(mail_session)
assert (hint["state"], hint["linked"]) == ("ask", False) and hint["bot"].endswith("?start=transfer")
proof, token = begin("link", mail_session)
start(mailed, token)
decide(mailed, proof)
expect(200, prefix + "complete", proof, mail_session)
assert rights(mailed) == "1|1|1"
assert expect(200, "account", session=mail_session)[1]["email"] == address
assert free_club(mail_session) is None
# One title for the club and its chat is one line of the cabinet.
terms = expect(200, "courses/cabinet", session=mail_session)[1]["transfer"]
assert [term["title"] for term in terms] == ["Клуб участнику на дату переезда"]

# A stranger links the victim's Telegram by deceit. «Это не я» returns the place to its owner.
_, thief = account()
proof, token = begin("link", thief)
start(victim, token)
decide(victim, proof)
expect(200, prefix + "complete", proof, thief)
assert rights(victim) == "1|1|1"
assert expect(200, "community/club", session=thief)[1]["rows"]
update(victim, "revoke:" + proof["attemptId"], True)
assert rights(victim) == "0|0|0"
assert text(victim).startswith(welcome) and rights(victim) == "1|1|1"
assert sql("""SELECT count(*) FROM access_purchase_rights r JOIN transfer_roster t ON t.telegram_id=:'person'
              WHERE r.migration_title IS NOT NULL AND r.kind='club' AND r.revoked_at IS NOT NULL
              AND r.purchase_id<>t.basis""", person=victim) == "2"  # the stranger's one and the overtaken join

# Unlinking first does not let the stranger keep the place.
_, thief = account()
proof, token = begin("link", thief)
start(robbed, token)
decide(robbed, proof)
expect(200, prefix + "complete", proof, thief)
assert rights(robbed) == "1|1|1"
sql("DELETE FROM identity.telegram_link WHERE telegram_id=:'person'", person=robbed)
assert expect(200, "community/club", session=thief)[1]["rows"]
update(robbed, "revoke:" + proof["attemptId"], True)
assert not expect(200, "community/club", session=thief)[1]["rows"]
assert text(robbed).startswith(welcome) and rights(robbed) == "1|1|1"

# An expired month does not hide a revoked club right.
lapsed_account = str(uuid4())
sql("""INSERT INTO identity."user"(id,name,"createdAt","updatedAt") VALUES(:'id','',now(),now());
       INSERT INTO identity.telegram_link(bot,telegram_id,account_id) VALUES('controlled',:'person',:'id');
       INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at,revoked_at) VALUES
        (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',NULL,now()),
        (gen_random_uuid(),:'id','club','00000000-0000-4000-8000-000000000040',now()-interval '1 day',NULL)""",
    id=lapsed_account, person=lapsed)
assert welcome not in text(lapsed) and rights(lapsed) == "1|0|0"

# Monthly payers, refunds, strangers and those who joined later receive nothing.
for person in (monthly, both, refunded, stranger, late, joined, queued, expelled, revoked):
    assert welcome not in text(person), person
    assert rights(person) == ("1|0|0" if person in (revoked, queued) else "0|0|0")
late_session = sign_in(late)
assert free_club(late_session) is None
assert rights(late) == "1|0|0"


def reviewed():
    rows = operate("roster", dict(action="status"))["review"]
    return {row["telegram"]: row["reason"] for row in rows}


assert reviewed() == {str(monthly): "monthly", str(both): "monthly-in-course",
                      str(refunded): "refund", str(late): "unlisted", str(joined): "unlisted", str(queued): "unlisted",
                      str(revoked): "revoked",
                      str(lapsed): "revoked"}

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
# The list knows the person, the place still waits: the page of an offer says so.
payer_session = sign_in(payer)
held = free_club(payer_session)
assert (held["state"], held["waits"]) == ("place", "payment") and rights(payer) == "1|0|0"
unpaid = next(o for o in expect(200, "commerce/orders?enrollment=1&plans=3", session=payer_session)[1] if o["id"] == order)
assert unpaid["freeClub"] == held
sql("DELETE FROM commerce_attempts WHERE order_id=:'o'; DELETE FROM commerce_orders WHERE id=:'o'", o=order)
assert free_club(payer_session)["waits"] is None
assert text(payer).startswith(welcome) and rights(payer) == "1|1|1"
assert str(payer) not in reviewed()

# The owner corrects the list. The day of the move stays, and nobody loses received access.
shifted = dict(deepcopy(roster), revision=2, cutover="2024-03-01T12:00:00.000Z")
operate("roster", dict(action="preview", roster=shifted, snapshot=snapshot), "stale_roster")
corrected = dict(deepcopy(roster), revision=2)
corrected["monthly"] = [str(monthly)]
corrected["groups"][0]["members"].remove(str(member))
correction = apply("roster", roster=corrected, snapshot=snapshot)
assert correction["added"] == [str(both)] and correction["alreadyClaimed"] == [str(member)]
assert text(both).startswith(welcome) and rights(both) == "1|1|1"
assert text(member).startswith(welcome) and rights(member) == "1|1|1"
operate("roster", dict(action="preview", roster=roster, snapshot=snapshot), "stale_roster")

# A moved cabinet without a right of its own receives the place as everybody else.
assert text(guest).startswith(welcome) and rights(guest) == "1|1|1"
# The transfer linked this Telegram, and the list does not name it. Only a silent Telegram leaves the question open.
moved_buyer(user + 25)
moved_session = sign_in(user + 25)
assert free_club(moved_session) is None
sql("INSERT INTO transfer_roster_review(bot,telegram_id,reason) VALUES('controlled',:'person','unchecked')", person=user + 25)
assert (free_club(moved_session)["state"], free_club(moved_session)["linked"]) == ("ask", True)
# After a change of the bot's rights a group proves nothing. The person is not lost.
changes(-1003802, 100, "member", "administrator", user + 8, own=True)
assert welcome not in text(missed) and rights(missed) == "0|0|0"
assert reviewed()[str(missed)] == "unlisted"
since = {g["chat"]: g["since"] for g in operate("roster", dict(action="status"))["groups"]}
assert since["-1003802"] > day > since["-1003900"]
# A corrected list does not withdraw a place that the bot found itself.
assert text(unknown).startswith(welcome) and rights(unknown) == "1|1|1"
assert str(unknown) not in correction["alreadyClaimed"]
assert operate("roster", dict(action="status"))["claimed"] == 15
report_passed(
    244,
    "roster.json",
    [
        "Участник клуба, выпускник курса и перенесённый ученик получили одно бессрочное членство после первой команды. Повтор ничего не добавил.",
        "Вход с сайта и привязка Telegram к кабинету с почтой открыли тот же доступ.",
        "Помесячные подписчики, возврат, посторонний и вступивший позже доступа не получили. Участник вне списка попал на разбор.",
        "Участника вне списка бот узнал в самой группе. Вступивший после даты переезда доступа не получил, даже если его команда обогнала запись о вступлении.",
        "Незавершённая оплата клуба остановила выдачу до сверки.",
        "Кнопка «Это не я» вернула место владельцу Telegram. Повторная команда открыла доступ снова.",
        "До оплаты клуба кабинет без Telegram видит, как проверить бесплатное место, а человек из списка – что клуб уже положен.",
        "Исправление списка не сдвинуло дату переезда и не отняло полученный доступ.",
    ],
)
