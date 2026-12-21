"""An offline, private handoff rehearsed only against synthetic PostgreSQL data."""

from copy import deepcopy
from transfer_backup import restored_transfer, COUNTS
from transfer_library import (
    check_bases,
    stage_import_library,
    old_link,
    check_existing_chat,
    check_old_lesson,
    transfer_entry,
)
from controlled_evidence import report_passed
import json
import subprocess
from uuid import uuid4

from identity_fixture import (
    account,
    begin,
    cookie,
    decide,
    expect,
    prefix,
    sql,
    start,
    status,
    user,
)

server = status["project"] + "-api-1"
issuer = "https://login.example.test"
old = "800001"
series = str(uuid4())
mail = uuid4().hex + "@example.test"
club = "00000000-0000-4000-8000-000000000040"
room = "00000000-0000-4000-8000-000000000039"
cutover = "2024-02-29T12:00:00.000Z"
earlier = "2024-02-01T10:00:00.000Z"


def command(action, snapshot, confirmation=None, error=None, *, replica=None):
    value = dict(action=action, snapshot=snapshot)
    if confirmation is not None:
        value["confirmation"] = confirmation
    result = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            *(["-e", "PGDATABASE=" + replica] if replica else []),
            server,
            "node",
            "dist/apps/server/transfer.js",
        ],
        input=json.dumps(value),
        capture_output=True,
        text=True,
        timeout=40,
    )
    assert mail not in result.stdout + result.stderr and str(user) not in result.stderr
    if error is not None:
        assert result.returncode != 0 and result.stderr.strip() == error, (
            result.returncode,
            result.stderr[:110],
        )
        assert not result.stdout
        return
    assert result.returncode == 0 and not result.stderr, (result.returncode, result.stderr[:105])
    return json.loads(result.stdout)


def review_club_news():
    from identity_fixture import output

    email, author = account()
    role = ["docker", "exec", "-i", server, "node", "dist/apps/server/author.js"]
    output(*role, "grant", data=email)
    try:
        request = dict(
            action="reviewAnnouncement",
            audience={"club": True},
            operationId=str(uuid4()),
            title="Встреча в клубе",
            text="Практическое занятие",
            notify=True,
            publish=False,
        )
        return expect(200, "courses", request, author)[1]["approval"]["audience"]
    finally:
        output(*role, "revoke", data=email)


def actor(i):
    return dict(id=i, ref="cabinet-" + i, state="active")


def grant(i, account="first"):
    return dict(
        id=i,
        account=account,
        kind="course",
        target="legacy",
        basis="manual",
        startsAt=earlier,
        expiresAt=None,
        revokedAt=None,
    )


def person(name, n):
    return dict(identity=name, bot=old, telegram=str(n), delivery="allowed")


def totals():
    return sql("""SELECT (SELECT count(*) FROM commerce_orders),(SELECT count(*) FROM commerce_attempts),
      (SELECT count(*) FROM commerce_payments),(SELECT count(*) FROM commerce_club_consents),
      (SELECT count(*) FROM commerce_club_renewals),(SELECT count(*) FROM funnels.delivery),
      (SELECT count(*) FROM funnels.contact),(SELECT count(*) FROM identity.contact_notification)""")


def counts():
    return sql("""SELECT (SELECT count(*) FROM identity."user"),
      (SELECT count(*) FROM identity.telegram_link),(SELECT count(*) FROM access_purchase_rights),
      (SELECT count(*) FROM transfer_history),(SELECT count(*) FROM transfer_ledger)""")


source = dict(
    schema=1,
    series=series,
    revision=1,
    asOf=cutover,
    directory=dict(
        issuer=issuer,
        oldBot=old,
        newBot="controlled",
        accounts=[
            actor("first"),
            actor("second"),
            actor("free"),
            dict(actor("blocked"), state="blocked"),
            actor("mismatch"),
        ],
        logins=[
            dict(account="first", issuer=issuer, subject="s-1", telegram=str(user)),
            dict(account="second", issuer=issuer, subject="s-2", telegram=str(user + 1)),
            dict(account="free", issuer=issuer, subject="s-3", email=mail),
            dict(account="blocked", issuer=issuer, subject="s-4", telegram=str(user + 2)),
            dict(account="mismatch", issuer=issuer, subject="s-5", telegram=str(user + 3)),
        ],
        links=[
            dict(ref="cabinet-first", identity="bot-1", version=9, state="verified"),
            dict(ref="cabinet-second", identity="no-news", version=1, state="verified"),
            dict(ref="cabinet-mismatch", identity="bot-2", version=2, state="verified"),
        ],
        contacts=[
            person("bot-1", user),
            person("bot-2", user + 4),
            person("visitor", user + 5),
            dict(person("no-news", user + 1), delivery="opted-out"),
        ],
    ),
    entitlements=dict(
        original="legacy",
        cutover=cutover,
        rights=[
            grant("hand"),
            dict(grant("bought"), basis="purchase", payment="paid"),
            grant("blocked-hand", "blocked"),
        ],
        subscriptions=[],
        payments=[
            dict(id="paid", account="first", state="paid"),
            dict(id="bundle", account="first", state="paid"),
        ],
    ),
    destinations=dict(
        courses=[],
        materials=[],
        recordings=[],
        communities=[dict(id="chat", target=room, chat="-1003801")],
        club=[dict(target=club, chat="-1003802")],
    ),
    progress=[],
)

mapping, cid, mid, film, block, recording = stage_import_library()
source["destinations"].update(mapping)
source["entitlements"]["rights"].extend(
    [
        dict(grant("independent"), target="course", basis="purchase", payment="bundle"),
        dict(
            grant("classroom"), kind="community", target="chat", basis="purchase", payment="bundle"
        ),
        dict(grant("material"), kind="material", target="lesson"),
    ]
)
source["progress"] = [
    dict(kind="read", target="lesson", account="first", at=earlier, completed=True),
    dict(kind="position", target="take", account="first", at=earlier, seconds=7.25),
    dict(kind="bookmark", target="lesson", account="first", at=earlier),
    dict(kind="read", target="extra", account="first", at=earlier, completed=False),
]
duplicate_address = uuid4().hex + "@example.test"
source["directory"]["accounts"].append(actor("occupied"))
source["directory"]["logins"].append(
    dict(account="occupied", issuer=issuer, subject="s-occupied", email=duplicate_address)
)
sql("INSERT INTO funnels.workshop_waitlist(subject) VALUES ('bot:'||:'id')", id=user + 1)
conflict = command("preview", source)
assert any(
    r["reason"] == "workshop-conflict" and r["source"] == "second" for r in conflict["review"]
)
assert not conflict["canApply"]
command("apply", source, conflict["confirmation"], "transfer_review_required")
assert (
    sql(
        "DELETE FROM funnels.workshop_waitlist WHERE subject='bot:'||:'id' RETURNING 1", id=user + 1
    )
    == "1"
)
unexpected = deepcopy(source)
unexpected["entitlements"]["subscriptions"] = ["first", "free"]
held = command("preview", unexpected)
assert not held["canApply"] and not any(b["member"] for b in held["buyers"])
assert {r["source"] for r in held["review"] if r["reason"] == "source-subscription"} == {
    "first",
    "free",
}
command("apply", unexpected, held["confirmation"], "transfer_review_required")
candidate = command("preview", source)
assert any(b["source"] == "occupied" for b in candidate["buyers"])
account(duplicate_address)
sql("INSERT INTO funnels.contact(bot,id) VALUES ('controlled',:'id')", id=user + 1)
before = totals()
initial = counts()
command("apply", source, candidate["confirmation"], "transfer_confirmation_changed")
for table, property, value in [
    ("club", "chat", "-12345"),
    ("courses", "materials", ["lesson"]),
    ("materials", "open", True),
    ("recordings", "material", "extra"),
]:
    invalid = deepcopy(source)
    invalid["destinations"][table][0][property] = value
    command(
        "preview",
        invalid,
        error="wrong_transfer_chat" if table == "club" else "unverified_transfer_map",
    )
assert counts() == initial
plan = command("preview", source)
assert len(plan["confirmation"]) == 64
assert [r["source"] for r in plan["buyers"]] == ["first", "second", "free"]
assert [r["source"] for r in plan["buyers"] if r["member"]] == ["first"]
assert plan["notices"]["groups"] == dict(members=["bot-1"], others=["visitor"], excluded=2)
assert {row["reason"] for row in plan["review"]} == {
    "blocked",
    "telegram-mismatch",
    "orphan-right",
    "occupied-identity",
}
assert plan["unregistered"] == ["visitor"]
assert command("preview", source) == plan and counts() == initial
command("apply", source, "0" * 64, "transfer_confirmation_changed")
command("preview", dict(source, secret=mail), error="invalid_transfer")
assert counts() == initial and totals() == before
assert plan["canApply"]
baseline = sql(COUNTS)
saved = command("apply", source, plan["confirmation"])
assert saved["buyers"] == plan["buyers"] and saved["changes"] == plan["changes"]
applied = counts()
restored_transfer(command, source, baseline)
assert counts() == applied
first, second, free = [b["account"] for b in plan["buyers"]]
assert (
    sql(
        """SELECT count(*) FROM identity."user" WHERE id=:'id' AND email=:'m' AND "emailVerified" """,
        id=free,
        m=mail,
    )
    == "1"
)
assert (
    sql(
        """SELECT count(*) FROM identity.telegram_link WHERE telegram_id IN (:'a',:'b',:'c')""",
        a=user + 2,
        b=user + 3,
        c=user + 5,
    )
    == "0"
)


def memberships(who):
    return sql(
        """SELECT count(*),count(DISTINCT purchase_id),count(*) FILTER(WHERE kind='club' AND expires_at IS NULL
          AND starts_at + interval '1 year' < now() AND revoked_at IS NULL)
        FROM access_purchase_rights WHERE account_id=:'id' AND (kind='club' OR (kind='community' AND target_id=:'club'))""",
        id=who,
        club=club,
    )


assert memberships(first) == "2|1|1"
assert memberships(second) == memberships(free) == "0|0|0"
assert totals() == before
again = command("preview", source)
assert again["changes"]["add"] == again["changes"]["replace"] == again["changes"]["remove"] == 0
command("apply", source, again["confirmation"])
assert counts() == applied and totals() == before
transfer_entry(user, active=True)
transfer_entry(user + 1, active=False)
assert counts() == applied and totals() == before
proof, token = begin("login")
assert start(user, token)["purpose"] == "login"
decide(user, proof)
session = cookie(expect(200, prefix + "complete", proof)[0])
assert expect(200, "account", session=session)[1]["accountId"] == first

# Eligibility in the former bot never opts a member into optional news in the new one.
preference = "courses/news-preference"
for category in [preference, "courses/live/preferences/announcements"]:
    assert expect(200, category, session=session)[1] == {"enabled": False}
assert review_club_news() == 0
expect(200, preference, {"enabled": True}, session)
assert review_club_news() == 1
expect(200, preference, {"enabled": False}, session)
assert review_club_news() == 0
full_chat = check_existing_chat(user, session)
rooms = expect(200, "community/" + cid, session=session)[1]["rows"]
assert [row["id"] for row in rooms] == [room]
check_bases(first, mid, cid, room)
lesson = "lessons/" + mid
video = "lessons/" + film
playback = video + "/playback/" + block
old_link("first-light?returnTo=https://other.example.test/", "/" + lesson)
old_link("missing", None)
expect(401, lesson)
view = expect(200, lesson, session=session)[1]
assert view["saved"] and view["completed"] and view["received"][0]["personal"]
assert expect(200, playback, session=session)[1]["seconds"] == 7.25
expect(200, "courses/" + cid, session=session)
extra = "courses/" + cid + "/lessons/" + mapping["materials"][1]["target"]
assert not expect(200, extra, session=session)[1]["completed"]
check_old_lesson(session, mid, first)
expect(200, lesson + "/bookmark", dict(saved=False), session)
for reason in ["blocked", "expired-binding", "mismatch"]:
    held = deepcopy(source)
    held["revision"] = 2
    if reason == "blocked":
        held["directory"]["accounts"][0]["state"] = "blocked"
    elif reason == "expired-binding":
        held["directory"]["links"].append(
            dict(held["directory"]["links"][0], version=10, state="revoked")
        )
    else:
        held["entitlements"]["payments"][0]["state"] = "refunded"
    review = command("preview", held)
    assert not review["canApply"], reason
    command("apply", held, review["confirmation"], "transfer_review_required")
    assert memberships(first) == "2|1|1"
incomplete = deepcopy(source)
incomplete["revision"] = 2
incomplete["entitlements"]["rights"].pop()
command("preview", incomplete, error="incomplete_transfer")
remapped = deepcopy(source)
remapped["revision"] = 2
remapped["destinations"]["materials"][0]["slug"] = "bad"
command("preview", remapped, error="incomplete_transfer")
next_source = deepcopy(source)
next_source["progress"][1].update(seconds=18.5, at=cutover)
next_source["progress"][0].update(completed=False, at=cutover)
next_source["progress"][3].update(completed=True, at=cutover)
next_source.update(revision=2, asOf="2024-03-01T00:00:00.000Z")
batch = next_source["entitlements"]
batch["payments"][0]["state"] = "refunded"
for row in batch["rights"][:2]:
    row["revokedAt"] = cutover
batch["rights"].append(grant("new", "second"))
for who, delay, problem, subject in [
    (first, 0, "existing-lifetime", dict(source, revision=2)),
    (second, 1, "future-lifetime", next_source),
]:
    separate = str(uuid4())
    sql(
        """INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,starts_at)
          VALUES(:'p',:'id','club',:'club',now()+(:'day'::int*interval '1 day'))""",
        p=separate,
        id=who,
        club=club,
        day=delay,
    )
    overlap = command("preview", subject)
    assert not overlap["canApply"] and problem in [row["reason"] for row in overlap["review"]]
    command("apply", subject, overlap["confirmation"], "transfer_review_required")
    assert (
        sql("DELETE FROM access_purchase_rights WHERE purchase_id=:'id' RETURNING 1", id=separate)
        == "1"
    )
    assert memberships(first) == "2|1|1"
# A returning account may have opened a one-time lifetime form between
# snapshots. The delta must wait, even when no subscription exists.
form_id = str(uuid4())
sql(
    """INSERT INTO commerce_orders (id,account_id,receipt_contact,offer_id,title,amount,currency,parts)
       VALUES(:'oid',:'id','receipt@example.test',gen_random_uuid(),'Клуб',19500,'RUB',
       jsonb_build_array(jsonb_build_object('kind','club','id',:'club'::text,'title','Клуб','months',NULL,'days',NULL)));
       INSERT INTO commerce_attempts(order_id,connection,method,status,payment_url,checked_at,external_id,discovered,receipt_contact)
       VALUES(:'oid','test','test-once','pending','https://bank.example.test/checkout',
              now()+interval '1 day',:'ref',ARRAY[:'ref'],'receipt@example.test')""",
    oid=form_id,
    ref=uuid4().hex,
    id=second,
    club=club,
)
pending = command("preview", next_source)
assert (
    not pending["canApply"] and dict(source="second", reason="payment-review") in pending["review"]
)
command("apply", next_source, pending["confirmation"], "transfer_review_required")
assert memberships(second) == "0|0|0"
sql(
    "DELETE FROM commerce_attempts WHERE order_id=:'o'; DELETE FROM commerce_orders WHERE id=:'o'",
    o=form_id,
)
delta = command("preview", next_source)
assert [r["source"] for r in delta["buyers"] if r["member"]] == ["second"]
assert memberships(first) == "2|1|1"
command("apply", next_source, delta["confirmation"])
assert memberships(first) == "0|0|0" and memberships(second) == "2|1|1"
transfer_entry(user, active=False)
transfer_entry(user + 1, active=True)
# The second buyer declined messages with the old bot. The transfer created no consent.
assert review_club_news() == 0, "Transferred opt-out included in club news"
view = expect(200, lesson, session=session)[1]
assert not view["saved"] and view["completed"]
assert expect(200, extra, session=session)[1]["completed"]
assert expect(200, playback, session=session)[1]["seconds"] == 18.5
visit = expect(200, video + "/progress", dict(visit=True), session)[1]["visitId"]
expect(
    200,
    video + "/progress",
    dict(block=block, recording=recording, visitId=visit, seconds=3.75),
    session,
)
sql("INSERT INTO access_material_grants(account_id,material_id) VALUES (:'u',:'m')", u=first, m=mid)
command("preview", source, error="stale_transfer")
command("preview", dict(next_source, asOf="2024-03-02T00:00:00.000Z"), error="stale_transfer")
assert totals() == before
# A local contact change must protect the cabinet, not its imported rows.
sql(
    """UPDATE identity."user" SET email=:'m',"emailVerified"=true WHERE id=:'id'""",
    id=first,
    m=uuid4().hex + "@example.test",
)
# A workshop ticket requested after the import can outlive a visit to Telegram.
sql(
    """INSERT INTO funnels.workshop_ticket(digest,bot,contact_id,expires_at)
    VALUES(:'d','controlled',:'id',now()+interval '1 day')""",
    d=uuid4().hex,
    id=user + 1,
)
reverse = command("preview-rollback", next_source)
assert reverse["changes"]["preserve"] >= 3 and reverse["canApply"]
command("undo", next_source, reverse["confirmation"])
assert memberships(second) == "0|0|0"
assert expect(200, "account", session=session)[1]["accountId"] == first
assert sql("""SELECT count(*) FROM identity."user" WHERE id=:'id'""", id=free) == "0"
assert (
    sql(
        """SELECT count(*) FROM funnels.workshop_ticket w JOIN identity.telegram_link l
    ON w.bot=l.bot AND w.contact_id=l.telegram_id WHERE l.account_id=:'id' AND expires_at>now()""",
        id=second,
    )
    == "1"
)
assert (
    sql(
        """SELECT (SELECT count(*) FROM access_purchase_rights WHERE account_id=:'id'),
    (SELECT count(*) FROM access_material_grants WHERE account_id=:'id' AND material_id=:'m')""",
        id=first,
        m=mid,
    )
    == "0|1"
)
assert totals() == before
old_link("first-light", None)
assert expect(200, playback, session=session)[1]["seconds"] == 3.75
expect(200, lesson, session=session)
expect(403, "courses/" + cid, session=session)
assert totals() == before
report_passed(
    151,
    "transfer.json",
    [
        "Согласованный снимок рассчитан без записи. По контрольной сумме созданы три допустимых кабинета, одно бессрочное членство и независимые права.",
        "При двух основаниях сохранилось одно членство. Прежняя ссылка закрыта для гостя. Отписанный участник исключён из новостей.",
        "Действующее участие в группе проверено без входа заново "
        + ("через API сообщества." if full_chat else "через управляемую операцию Telegram."),
        "Восстановленная из логической копии база приняла повтор и откат без остатка. В кабинете проверены общая покупка курса с группой и единственное основание для материала.",
        "Повтор не внёс изменений. Дельта учла выдачу, отзыв, возврат, прочтение и новую позицию. Удалённая закладка не появилась.",
        "Команда, кнопка и старая ссылка открыли новый чат без старого кода. В браузере проверены запрет гостю, закрытый урок и бессрочный клуб.",
        "После отката оставлены самостоятельное право и позиция 3,75 с. Новых заказов, договоров, попыток оплаты и заданий на отправку нет.",
    ],
)
