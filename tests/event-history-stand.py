"""Rebuild two purchases and one refund from the event feed on an owned controlled stand."""

from datetime import datetime
import json
import os
from pathlib import Path
import re
from secrets import token_urlsafe
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

from identity_fixture import (
    account, begin, bot, decide, expect, output, revision, sql, start, status, update, updates, user, web,
)
from support_bank_fixture import attempt, checkout, container, notify, order_row, setup, wait

TARGET = "00000000-0000-4000-8000-000000000039"
CHAT = "-1003801"
STATE = "/tmp/community-provider.json"
EVENTS = "/api/v1/events"
AMOUNT = 39000
DELAY = 15
LESSON_TEXT = "Синтетическое упражнение по композиции."
MATERIAL_TEXT = "Синтетическая памятка из ролика."
REMINDER = "Отложенное напоминание о покупке."


def http(path, *, cookie=None, bearer=None, method="GET", code=200):
    headers = {"Origin": web}
    if cookie:
        headers["Cookie"] = cookie
    if bearer:
        headers["Authorization"] = "Bearer " + bearer
    try:
        response = urlopen(Request(web + path, headers=headers, method=method), timeout=15)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (method, path, response.status, code)
        return response.read().decode()


def page(after="0", limit=50, **auth):
    path = EVENTS + "?" + urlencode({"after": after, "limit": limit})
    result = json.loads(http(path, **auth))
    assert set(result) == {"events", "nextCursor"}
    assert isinstance(result["events"], list) and len(result["events"]) <= limit
    cursor = result["nextCursor"]
    assert isinstance(cursor, str) and re.fullmatch(r"0|[1-9][0-9]*", cursor)
    if result["events"]:
        assert int(cursor) > int(after), "A nonempty page must advance its cursor"
    else:
        assert cursor == after, "An empty page must preserve its cursor"
    for event in result["events"]:
        assert set(event) == {"id", "type", "version", "occurredAt", "objects"}
        UUID(event["id"])
        assert isinstance(event["type"], str) and event["type"]
        assert type(event["version"]) is int and event["version"] == 1
        stamp = datetime.fromisoformat(event["occurredAt"].replace("Z", "+00:00"))
        assert stamp.utcoffset() is not None
        assert isinstance(event["objects"], dict)
    return result["events"], cursor


def history(*, after="0", limit=50, **auth):
    events = []
    for _ in range(200):
        batch, after = page(after, limit, **auth)
        if not batch:
            assert len({event["id"] for event in events}) == len(events), "Duplicate event IDs across pages"
            return events, after
        events.extend(batch)
    raise AssertionError("Event pagination did not reach the tail")


def select(events, kind, **objects):
    return [
        event for event in events if event["type"] == kind
        and all(event["objects"].get(key) == value for key, value in objects.items())
    ]


def only(events, kind, **objects):
    matches = select(events, kind, **objects)
    assert len(matches) == 1, (kind, objects, len(matches))
    return matches[0]


def event_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def purchase_sources(events, offer):
    """Replay confirmed contact bindings and entries up to each purchase."""
    bindings = {}
    entries = {}
    sources = {}
    # Stable sorting preserves feed order when two facts have the same timestamp.
    ordered = sorted(events, key=lambda event: event_time(event["occurredAt"]))
    for event in ordered:
        kind, fact = event["type"], event["objects"]
        if kind in ("account.linked", "account.link_observed"):
            bindings[fact["account"]] = fact["contact"]
        elif kind == "account.unlinked" and bindings.get(fact["account"]) == fact["contact"]:
            del bindings[fact["account"]]
        elif kind == "bot.entered" and fact.get("source"):
            entries.setdefault(fact["contact"], []).append(fact["source"])
        elif kind == "purchase.confirmed" and fact["offer"] == offer:
            sources[fact["order"]] = list(entries.get(bindings.get(fact["account"]), ()))
    return sources


def tick(outcome="delivered"):
    return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "tick", outcome))


def start_community():
    fixture = Path("tests/community-provider-fixture.mjs").read_text()
    output("docker", "exec", "-i", bot, "sh", "-c", "cat > /tmp/community-provider.mjs", data=fixture)
    output("docker", "exec", "-i", bot, "sh", "-c", "cat > " + STATE,
           data=json.dumps({"members": {}, "events": []}))
    output("docker", "exec", "-d", "-w", "/app/dist/packages", bot, "sh", "-c",
           "node --input-type=module < /tmp/community-provider.mjs")


def join(url, person, update_id):
    """Submit the same authenticated join request that the live Telegram bot forwards."""
    event = {"chat": {"id": int(CHAT)}, "from": {"id": person, "is_bot": False},
             "invite_link": {"invite_link": url}}
    script = """
const response = await fetch(new URL('/internal/community/join', process.env.API_URL), {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.TELEGRAM_INTERNAL_SECRET,
    'Content-Type': 'application/json',
  },
  body: process.argv[1],
});
if (!response.ok) throw new Error('Community join rejected: ' + response.status);
console.log(await response.text());
"""
    return json.loads(output("docker", "exec", bot, "node", "--input-type=module", "-e", script,
                             json.dumps({"event": event, "updateId": update_id})))["handled"]


def verify_early_refund(owner, buyer, course, token, after):
    """Record a bank refund before its charge exists, then apply support's decision."""
    amount = AMOUNT + 1
    sale = checkout(owner, buyer, course, amount, "tbank")
    order = sale["order"]

    def support(action, **fields):
        return expect(200, "support", dict(action=action, **fields), owner)[1]

    for _ in range(2):
        assert notify(sale, "REFUNDED") == (200, "OK")
    assert not support("read", id=order)["payments"]
    assert not order_row(buyer, order)["paid"]
    early, _ = history(after=after, bearer=token)
    refund = only(early, "refund.confirmed", order=order)
    assert not select(early, "payment.confirmed", order=order)
    assert not select(early, "purchase.confirmed", order=order)
    assert not select(early, "access.issued", order=order)

    assert notify(sale, "CONFIRMED") == (200, "OK")
    payment = support("read", id=order)["payments"]
    assert len(payment) == 1 and payment[0]["refundStatus"] == "observed"
    decision = support("refund", connection=sale["connection"], external_id=sale["reference"])
    assert decision["status"] == "confirmed"
    assert order_row(buyer, order)["state"] == "refunded"

    final, cursor = history(after=after, bearer=token)
    charged = only(final, "payment.confirmed", order=order, attempt=sale["attempt"], amount=amount, currency="RUB")
    persisted_refund = only(final, "refund.confirmed", order=order)
    assert persisted_refund == refund
    assert final.index(persisted_refund) < final.index(charged)
    assert all(refund["objects"][key] == charged["objects"][key]
               for key in ("payment", "attempt", "amount", "currency"))
    return {"refunds": 1, "cursor": cursor}


def verify(owner, buyer, other, buyer_email, other_email, token):
    def author(path, action, **fields):
        return expect(200, path, dict(action=action, **fields), owner)[1]

    suffix = uuid4().hex[:10]
    first_source, last_source, unknown = ("video-a-" + suffix, "video-b-" + suffix, "unknown-" + suffix)
    buyer_id = expect(200, "account", session=buyer)[1]["accountId"]
    other_id = expect(200, "account", session=other)[1]["accountId"]
    course = author("courses", "create", title="Основы композиции")["id"]
    lesson = author("courses", "addLesson", courseId=course, version=1, title="Ритм",
                    text=LESSON_TEXT, publish=True)["materialId"]
    author("courses", "publishProgramme", courseId=course, version=2)
    course_page = f"/courses/{course}?published=1"
    lesson_page = f"/courses/{course}/lessons/{lesson}"
    community_path = f"community/{course}"
    invite_path = f"{community_path}/{TARGET}"
    offer = expect(200, "commerce/offers", {
        "title": "Курс и практикум", "amount": AMOUNT, "parts": [
            {"kind": "course", "id": course, "title": "Основы композиции", "days": None},
            {"kind": "community", "id": TARGET, "title": "Практикум", "days": 30},
        ],
    }, owner)[1]["id"]

    def publish(source, steps):
        offer_url = f"{web}/offers/{offer}?{urlencode({'source': source})}"
        draft = {
            "title": "Путь от ролика",
            "material": {"title": "Памятка", "content": f"{MATERIAL_TEXT}\n{offer_url}"},
            "first": steps[0]["id"],
            "steps": steps,
        }
        saved = author("funnels", "save", slug=source, expectedRevision=0, draft=draft)
        version = author("funnels", "publish", slug=source, expectedRevision=saved["revision"])["versionId"]
        entry = author("funnels", "entry", source=source, versionId=version)
        assert entry["source"] == source
        return version, parse_qs(urlsplit(entry["botUrl"]).query)["start"][0]

    first_version, first_start = publish(first_source, [
        {"id": "welcome", "text": "Вводный шаг", "delaySeconds": 0, "choices": [
            {"label": "Напомнить о покупке", "next": "reminder"},
            {"label": "Другой шаг", "next": "other"},
        ]},
        {"id": "reminder", "text": REMINDER, "delaySeconds": DELAY, "offerId": offer},
        {"id": "other", "text": "Другой шаг", "delaySeconds": 0},
    ])
    last_version, last_start = publish(last_source, [
        {"id": "welcome", "text": "Второй вводный шаг", "delaySeconds": 0},
    ])

    def enter(person, start_token, outcome="delivered"):
        receipt = next(updates)
        assert update(person, "/start " + start_token, update_id=receipt)["kind"] == "queued"
        item = tick(outcome)
        assert item.get("method") == "sendDocument" and item["document"].startswith(MATERIAL_TEXT + "\n")
        assert item["chat"] == str(person) and item["outcome"] == outcome
        return receipt, item

    first_update, first_file = enter(user, first_start)
    welcome = tick()
    assert welcome.get("text") == "Вводный шаг" and welcome.get("chat") == str(user)
    last_update, last_file = enter(user, last_start)
    assert tick().get("text") == "Второй вводный шаг"
    update(user, "/start " + last_start, update_id=last_update)
    unrelated_update, unrelated_file = enter(user + 1, first_start, "unknown")
    unknown_update = next(updates)
    assert update(user + 1, "/start f_" + unknown, update_id=unknown_update)["kind"] == "queued"
    assert tick().get("text") == "Ссылка на материал недоступна."
    assert tick()["kind"] == "idle"

    proof, link_token = begin("link", buyer)
    start(user, link_token)
    decide(user, proof)
    expect(200, "auth/telegram/complete", proof, buyer)
    assert str(expect(200, "auth/telegram/link", session=buyer)[1]["telegramId"]) == str(user)
    assert expect(200, "auth/telegram/link", session=other)[1]["telegramId"] is None

    for source, item in ((first_source, first_file), (last_source, last_file)):
        link_url = urlsplit(item["document"].splitlines()[-1])
        assert f"{link_url.scheme}://{link_url.netloc}" == web and link_url.path == f"/offers/{offer}"
        assert parse_qs(link_url.query) == {"source": [source]}
        assert "Курс и практикум" in http(f"{link_url.path}?{link_url.query}", cookie=buyer)
    assert "Курс и практикум" in http(f"/offers/{offer}?{urlencode({'source': unknown})}", cookie=other)
    expect(403, invite_path, {}, buyer)
    expect(403, lesson_page.removeprefix("/"), session=buyer)

    def reserve(session, connection):
        order = str(uuid4())
        fields = {"id": order, "offer": offer}
        assert expect(200, "commerce/orders", fields, session)[1] == {"id": order}
        assert expect(200, "commerce/orders", fields, session)[1] == {"id": order}
        return attempt(session, order, AMOUNT, connection)

    sale = reserve(buyer, "tbank")
    unattributed_sale = reserve(other, "test")
    order = sale["order"]
    other_order = unattributed_sale["order"]

    def fiscal(kind):
        document = str(3900000000 + uuid4().int % 90000000)
        url = "https://fiscal.example.test/document/" + document
        notice = dict(Type=1 if kind == "payment" else 2, FiscalDocumentNumber=int(document), Url=url)
        for _ in range(2):
            assert notify(sale, "RECEIPT", **notice) == (200, "OK")
        receipts = author("support", "read", id=order)["receipts"]
        matches = [r for r in receipts if r["kind"] == kind and r["status"] == "issued"]
        assert len(matches) == 1 and matches[0]["documentId"] == document and matches[0]["url"] == url
        return document, url

    worker = status["project"] + "-worker-1"
    output("docker", "stop", worker)
    try:
        choice = next(updates)
        before_choice = monotonic()
        update(user, f"f:{welcome['id']}:0", callback=True, update_id=choice)
        after_choice = monotonic()
        assert tick()["kind"] == "idle", "The reminder must be delayed"
        assert notify(sale) == (200, "OK")
        assert monotonic() < before_choice + DELAY, "Payment must succeed before the reminder is due"
        assert notify(sale) == (200, "OK")
        assert notify(unattributed_sale) == (200, "OK")

        for session, oid in ((buyer, order), (other, other_order)):
            row = order_row(session, oid)
            assert row["paid"] and not row["issued"]
        pending, _ = history(cookie=owner)
        for oid in (order, other_order):
            only(pending, "purchase.confirmed", order=oid, amount=AMOUNT, currency="RUB")
            only(pending, "access.pending", order=oid)
            assert not select(pending, "access.issued", order=oid)
        expect(403, lesson_page.removeprefix("/"), session=buyer)
        private_fiscal = fiscal("payment")
    finally:
        output("docker", "start", worker)

    for session, oid in ((buyer, order), (other, other_order)):
        wait(lambda: order_row(session, oid)["issued"])
    expect(403, invite_path, {}, other)
    assert "Ритм" in http(course_page, cookie=buyer)
    assert LESSON_TEXT in http(lesson_page, cookie=buyer)

    def membership():
        rows = expect(200, community_path, session=buyer)[1]["rows"]
        return next(row["state"] for row in rows if row["id"] == TARGET)

    prejoin, prejoin_cursor = history(cookie=owner)
    assert not select(prejoin, "community.joined", account=buyer_id, community=TARGET)
    issued_invitation = expect(200, invite_path, {}, buyer)[1]
    assert issued_invitation["state"] == "outside"
    invitation = issued_invitation["url"]
    join_update = next(updates)
    assert join(invitation, user, join_update)
    assert not join(invitation, user, join_update)

    def expire_approved_invitation():
        # Shift only the invitation clock after the worker has approved the real join request.
        return sql("""
            UPDATE community_invitations AS invitation SET expires=now()
            FROM community_join_requests AS request
            WHERE request.bot='controlled' AND request.update_id=:'update'
              AND request.digest=invitation.digest AND request.approved AND NOT request.finished
            RETURNING invitation.expires
            """, update=join_update)

    expired_at = event_time(wait(expire_approved_invitation))
    expired_at = expired_at.replace(microsecond=expired_at.microsecond // 1000 * 1000)

    def worker_observed_membership():
        events, _ = history(after=prejoin_cursor, bearer=token)
        return select(events, "community.joined", account=buyer_id, community=TARGET)

    observed = wait(worker_observed_membership)
    assert len(observed) == 1 and event_time(observed[0]["occurredAt"]) >= expired_at
    provider = json.loads(output("docker", "exec", bot, "cat", STATE))
    assert provider["events"].count(["approveChatJoinRequest", CHAT, str(user)]) == 1
    assert membership() == "member"

    sleep(max(0, after_choice + DELAY + .1 - monotonic()))
    assert tick()["kind"] == "idle", "The purchased offer's overdue reminder is still sendable"

    before, checkpoint = history(cookie=owner)
    paid = only(before, "payment.confirmed", order=order, attempt=sale["attempt"], amount=AMOUNT, currency="RUB")
    payment_ref = paid["objects"]["payment"]
    refund = {"connection": "tbank", "external_id": sale["reference"]}
    assert not select(before, "refund.confirmed", payment=payment_ref)
    expect(403, "support", dict(action="refund", **refund), buyer)
    for _ in range(2):
        assert author("support", "refund", **refund)["status"] == "confirmed"
    assert order_row(buyer, order)["state"] == "refunded"
    assert order_row(other, other_order)["state"] == "issued"
    expect(403, lesson_page.removeprefix("/"), session=buyer)
    expect(403, invite_path, {}, buyer)
    private_refund = fiscal("refund")

    # Both purchases and access preceded the reader's first connection.
    request = EVENTS + "?after=0&limit=50"
    http(request, code=401)
    http(request, cookie=buyer, code=403)
    http(request, bearer=token_urlsafe(32), code=401)
    http(request, bearer=token, method="POST", code=405)
    http("/api/v1/author", bearer=token, code=401)
    http("/author/events", bearer=token, code=401)
    assert "История событий" in http("/author/events", cookie=owner)
    assert "Возврат подтверждён" in http(f"/author/events?after={checkpoint}", cookie=owner)
    for invalid in ("after=-1&limit=50", "after=0&limit=0", "after=0&limit=101", "after=0&after=1"):
        http(EVENTS + "?" + invalid, bearer=token, code=400)

    events, tail = history(bearer=token)
    assert (events, tail) == history(cookie=owner)
    assert (events, tail) == history(bearer=token, limit=2)
    assert (events, tail) == history(bearer=token, limit=3), "Replaying the feed changed existing events"
    suffix_events, resumed = history(after=checkpoint, limit=1, bearer=token)
    assert resumed == tail and events == before + suffix_events
    refund_event = only(events, "refund.confirmed", order=order, payment=payment_ref,
                        attempt=sale["attempt"], amount=AMOUNT, currency="RUB")
    assert refund_event in suffix_events
    assert not select(events, "refund.confirmed", order=other_order)
    revoked = only(suffix_events, "access.revoked", order=order, account=buyer_id, offer=offer)
    assert not select(events, "access.revoked", order=other_order)

    link = only(events, "account.linked", account=buyer_id)
    contact = link["objects"]["contact"]
    UUID(contact)
    assert not select(events, "account.linked", account=other_id)
    marked_entries = []
    for entry_id, source, item, version in (
        (first_update, first_source, first_file, first_version),
        (last_update, last_source, last_file, last_version),
    ):
        entry = only(events, "bot.entered", update=str(entry_id))
        assert entry["objects"]["contact"] == contact
        assert entry["objects"]["source"] == source and entry["objects"]["version"] == version
        marked_entries.append(entry)
        only(events, "delivery.delivered", contact=contact, entryUpdate=str(entry_id),
             delivery=item["id"], source=source, version=version)
        only(events, "offer.opened", offer=offer, account=buyer_id, linkSource=source)
    assert marked_entries == select(events, "bot.entered", contact=contact)
    unrelated = only(events, "bot.entered", update=str(unrelated_update), source=first_source)
    stranger = unrelated["objects"]["contact"]
    assert stranger != contact and not select(events, "account.linked", contact=stranger)
    only(events, "delivery.unknown", contact=stranger, delivery=unrelated_file["id"], source=first_source)
    unknown_entry = only(events, "bot.entered", update=str(unknown_update), contact=stranger)
    assert unknown_entry["objects"].get("source") is None and unknown_entry["objects"].get("version") is None
    unmarked_visit = only(events, "offer.opened", offer=offer, account=other_id)
    assert unmarked_visit["objects"].get("linkSource") is None

    only(events, "bot.chosen", contact=contact, update=str(choice), delivery=welcome["id"])
    only(events, "delivery.suppressed", contact=contact, offer=offer, step="reminder")
    assert not select(events, "delivery.delivered", contact=contact, offer=offer, step="reminder")
    targets = [{"kind": "community", "id": TARGET}, {"kind": "course", "id": course}]
    assert sorted(revoked["objects"]["targets"], key=lambda target: target["kind"]) == targets
    for oid, aid in ((order, buyer_id), (other_order, other_id)):
        sequence = [
            only(events, kind, order=oid, account=aid, offer=offer)
            for kind in ("checkout.started", "payment.confirmed", "purchase.confirmed", "access.pending", "access.issued")
        ]
        assert sequence == sorted(sequence, key=events.index)
        assert all(fact["objects"].get("source") is None for fact in sequence)
        for fact in sequence[3:]:
            assert sorted(fact["objects"]["targets"], key=lambda target: target["kind"]) == targets
    assert events.index(marked_entries[-1]) < events.index(link) < events.index(paid)
    programme = only(events, "programme.opened", account=buyer_id, course=course)
    opened = only(events, "lesson.opened", account=buyer_id, course=course, lesson=lesson)
    joined = only(events, "community.joined", account=buyer_id, community=TARGET)
    issued = only(events, "access.issued", order=order)
    chronology = [issued, programme, opened, joined, refund_event, revoked]
    assert chronology == sorted(chronology, key=events.index)
    for kind in ("programme.opened", "lesson.opened", "community.joined"):
        assert not select(events, kind, account=other_id)

    purchases = select(events, "purchase.confirmed", offer=offer)
    assert {e["objects"]["order"] for e in purchases} == {order, other_order}
    assert purchase_sources(events, offer) == {order: [first_source, last_source], other_order: []}
    second_payment = only(events, "payment.confirmed", order=other_order)
    assert second_payment["objects"]["payment"] != payment_ref
    ledger = {}
    for event in events + events:
        fact = event["objects"]
        if fact.get("order") in (order, other_order) and event["type"] in ("payment.confirmed", "refund.confirmed"):
            ledger[event["id"]] = event
    charged, refunded = (
        sum(e["objects"]["amount"] for e in select(ledger.values(), kind))
        for kind in ("payment.confirmed", "refund.confirmed")
    )
    assert charged == 2 * AMOUNT and refunded == AMOUNT

    serialized = json.dumps(events, ensure_ascii=False)
    for secret in (token, buyer_email, other_email, str(user), str(user + 1), link_token,
                   sale["reference"], unattributed_sale["reference"], *private_fiscal, *private_refund,
                   invitation, LESSON_TEXT, MATERIAL_TEXT, REMINDER, unknown):
        assert secret not in serialized, "Event feed exposed data outside the public contract"
    early_refund = verify_early_refund(owner, buyer, course, token, tail)
    return {"result": "PASS", "revision": revision, "provider": "controlled",
            "eventCount": len(events), "cursor": tail, "purchases": len(purchases),
            "refunds": 1, "grossKopecks": charged, "netKopecks": charged - refunded,
            "earlyBankRefund": early_refund}


def main():
    token = os.environ["CRM_READER_TOKEN"]
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", token)
    assert json.loads(http("/api/v1/stand"))["revision"] == revision
    setup()
    start_community()
    email, owner = account()
    buyer_email, buyer = account()
    other_email, other = account()
    role = ("docker", "exec", "-i", container, "node", "dist/apps/server/author.js")
    output(*role, "grant", data=email)
    try:
        result = verify(owner, buyer, other, buyer_email, other_email, token)
    finally:
        output(*role, "revoke", data=email)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
