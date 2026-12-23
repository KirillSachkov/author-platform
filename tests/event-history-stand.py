"""Rebuild two purchases and one refund from the event feed on an owned controlled stand."""

from cabinet_fixture import publish_sample_course, publish_test_offer
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
from secrets import token_urlsafe
import subprocess
from time import monotonic, sleep, time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

from identity_fixture import (
    account, begin, bot, db, decide, expect, output, revision, sql, start, status, update, updates, user, web,
)
from community_purchase import provider_state_file as STATE, start_provider_state, patch_provider_state, submit_join
from support_bank_fixture import attempt, checkout, container, notify, order_row, setup, wait

TARGET = "00000000-0000-4000-8000-000000000039"
CHAT = "-1003801"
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
    """Choose the first and last source using the binding at the purchase cursor."""
    entries = {}
    for event in select(events, "bot.entered"):
        fact = event["objects"]
        if fact.get("source"):
            entries.setdefault(fact["contact"], []).append((event_time(event["occurredAt"]), fact["source"]))
    for contact_entries in entries.values():
        contact_entries.sort(key=lambda entry: entry[0])

    checkouts = {e["objects"]["order"]: event_time(e["occurredAt"]) for e in select(events, "checkout.started")}
    checkout_binding = {}
    bindings = {}
    sources = {}
    for position,event in enumerate(events):
        kind, fact = event["type"], event["objects"]
        if kind in ("account.linked", "account.link_observed"):
            bindings[fact["account"]] = (fact["contact"],position)
        elif kind == "account.unlinked" and bindings.get(fact["account"],(None,))[0] == fact["contact"]:
            del bindings[fact["account"]]
        elif kind == "checkout.started":
            checkout_binding[fact["order"]] = bindings.get(fact["account"])
        elif kind == "purchase.confirmed" and fact["offer"] == offer:
            binding=checkout_binding.get(fact["order"])
            if not binding or binding != bindings.get(fact["account"]):
                sources[fact["order"]]=[]
                continue
            observed = event_time(event["occurredAt"])
            cutoff = checkouts.get(fact["order"]) if fact.get("timeBasis") == "platformConfirmation" else observed
            if cutoff is None:
                sources[fact["order"]] = []
                continue
            candidates = [source for stamp, source in entries.get(binding[0], ())
                          if stamp <= cutoff]
            sources[fact["order"]] = [candidates[0], candidates[-1]] if len(candidates) > 1 else candidates
            if any(cutoff < stamp <= observed for stamp, _ in entries.get(binding[0], ())):
                sources[fact["order"]] = [candidates[0], None] if candidates else []
    return sources


def verify_attribution_order():
    def event(second, kind, **objects):
        return {"occurredAt": f"2026-01-01T00:00:{second:02d}Z", "type": kind, "objects": objects}

    def purchase(order):
        return event(20, "purchase.confirmed", account="buyer", offer="offer", order=order, timeBasis="platformConfirmation")

    def checkout(order):
        return event(19,"checkout.started",account="buyer",order=order)
    events = [
        event(15,"bot.entered",contact="original",source="middle"),
        checkout("before-link"),
        event(16,"account.linked",account="buyer",contact="original"),
        purchase("before-link"),
        checkout("linked"), purchase("linked"),
        checkout("replaced-during-payment"),
        event(20,"account.unlinked",account="buyer",contact="original"),
        checkout("unlinked"),purchase("unlinked"),
        event(20,"account.linked",account="buyer",contact="new"),
        purchase("replaced-during-payment"),
        event(21,"checkout.started",account="buyer",order="relinked"),
        event(22,"purchase.confirmed",account="buyer",offer="offer",order="relinked",timeBasis="platformConfirmation"),
        event(18,"bot.entered",contact="original",source="last"),
        event(10,"bot.entered",contact="original",source="first"),
        event(21,"bot.entered",contact="original",source="too-late"),
        event(11,"bot.entered",contact="new",source="new-source"),
    ]
    assert purchase_sources(events,"offer") == {
        "before-link":[], "linked":["first","last"], "unlinked":[],
        "replaced-during-payment":[], "relinked":["new-source"],
    }
    ambiguous = events + [event(20,"bot.entered",contact="original",source="during-payment")]
    assert purchase_sources(ambiguous,"offer")["linked"] == ["first", None]


def tick(outcome="delivered"):
    return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "tick", outcome))


def start_community():
    start_provider_state({"members": {}, "events": []})


def join(url, person, update_id, *, date=None):
    return submit_join(url, person, update_id, CHAT, date=date)


def verify_admission_after_refund(owner, offer, invite_path, *, during_observation=False):
    """Refund the only purchase while the join worker is waiting to observe this recipient."""
    _, buyer = account()
    person = user + (5 if during_observation else 4)
    proof, token = begin("link", buyer)
    start(person, token)
    decide(person, proof)
    expect(200, "auth/telegram/complete", proof, buyer)

    order = str(uuid4())
    expect(200, "commerce/orders", {"id": order, "offer": offer}, buyer)
    sale = attempt(buyer, order, AMOUNT, "test")
    assert notify(sale) == (200, "OK")
    wait(lambda: order_row(buyer, order)["state"] == "issued")
    url = expect(200, invite_path, {}, buyer)[1]["url"]

    def moderation():
        try:
            state = json.loads(output("docker", "exec", bot, "cat", STATE))
        except json.JSONDecodeError:
            return []
        return [action for action, chat, recipient in state["events"]
                if (chat, recipient) == (CHAT, str(person))]

    def refund():
        decision = expect(200, "support", {
            "action": "refund", "connection": sale["connection"], "external_id": sale["reference"],
        }, owner)[1]
        assert decision["status"] == "confirmed"
        assert order_row(buyer, order)["state"] == "refunded"

    request_id=next(updates)
    if during_observation:
        hold = "/tmp/community-observe-hold-" + str(person)
        output("docker","exec",bot,"touch",hold)
        try:
            assert join(url,person,request_id)
            wait(lambda: subprocess.run(["docker","exec",bot,"test","-e",hold+".started"]).returncode == 0)
            refund()
        finally:
            output("docker","exec",bot,"rm","-f",hold)
    else:
        key = json.dumps(["controlled", str(person), TARGET], separators=(",", ":"))
        with subprocess.Popen(
            ["docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
             "-U", "platform", "-v", f"key={key}"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as holder:
            try:
                holder.stdin.write("SELECT pg_backend_pid() FROM pg_advisory_lock(hashtextextended(:'key',3902));\n")
                holder.stdin.flush()
                pid = int(holder.stdout.readline().strip())
                assert join(url, person, request_id)
                wait(lambda: sql(
                    """SELECT EXISTS (SELECT FROM pg_stat_activity WHERE wait_event='advisory'
                       AND :'holder'::int = ANY(pg_blocking_pids(pid)))""", holder=pid,
                ) == "t")
                assert not moderation()
                refund()
            finally:
                holder.stdin.close()
                holder.wait(timeout=5)

    wait(lambda:sql("SELECT finished AND NOT approved FROM community_join_requests WHERE update_id=:'u'",u=request_id)=="t")
    assert not moderation()
    return True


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


def replacement_code(email):
    def mailbox(path):
        with urlopen(status["mailboxUrl"] + "/api/v1/" + path, timeout=4) as response:
            return json.load(response)

    def message():
        return next((item for item in mailbox("messages")["messages"]
                     if item["Subject"] == "Замена Telegram"
                     and any(recipient["Address"] == email for recipient in item["To"])), None)

    item = wait(message)
    text = mailbox("message/" + item["ID"])["Text"]
    return re.search(r"\b\d{6}\b", text).group()


def verify_membership_replacement(buyer, email, account_id, course, token, after):
    """Keep both membership observations when a paid account changes its Telegram contact."""
    previous, replacement = user + 2, user + 3
    patch_provider_state(members={f"{CHAT}:{person}":"member" for person in (previous,replacement)})

    def membership():
        rows = expect(200, f"community/{course}", session=buyer)[1]["rows"]
        assert [row["state"] for row in rows if row["id"] == TARGET] == ["member"]

    proof, start_token = begin("link", buyer)
    start(previous, start_token)
    decide(previous, proof)
    expect(200, "auth/telegram/complete", proof, buyer)
    membership()
    baseline, _ = history(after=after, bearer=token)
    initial_link = only(baseline, "account.linked", account=account_id)
    initial_contact = initial_link["objects"]["contact"]
    initial_join = only(baseline, "community.joined", account=account_id, community=TARGET)
    assert initial_join["objects"]["contact"] == initial_contact

    route = "account/contact/"
    change = expect(200, route + "begin", {"kind": "telegram", "current": "email"}, buyer)[1]
    proof = expect(200, route + "current", {"id": change["id"], "code": replacement_code(email)}, buyer)[1]
    start_token = parse_qs(urlsplit(proof["botUrl"]).query)["start"][0]
    prompt = start(replacement, start_token)
    assert prompt["purpose"] == "change-next"
    assert prompt["attemptId"][:8] == proof["confirmationCode"]
    decide(replacement, prompt)
    expect(200, route + "next", {"id": change["id"]}, buyer)
    assert expect(200, "account", session=buyer)[1]["accountId"] == account_id
    assert str(expect(200, "auth/telegram/link", session=buyer)[1]["telegramId"]) == str(replacement)

    membership()
    membership()
    events, _ = history(after=after, bearer=token)
    unlinked = only(events, "account.unlinked", account=account_id, contact=initial_contact)
    links = select(events, "account.linked", account=account_id)
    assert len(links) == 2 and links[0] == initial_link
    new_contact = links[1]["objects"]["contact"]
    assert UUID(new_contact) != UUID(initial_contact)
    joined = select(events, "community.joined", account=account_id, community=TARGET)
    assert len(joined) == 2 and joined[0] == initial_join
    assert joined[1]["objects"]["contact"] == new_contact
    assert joined[0]["id"] != joined[1]["id"]
    chronology = [initial_link, initial_join, unlinked, links[1], joined[1]]
    assert chronology == sorted(chronology, key=events.index)

    replay, _ = history(after=after, limit=1, bearer=token)
    assert select(replay, "community.joined", account=account_id, community=TARGET) == joined
    return {"confirmedContacts": 2, "membershipEvents": len(joined)}


def verify_delayed_entry(owner, buyer, account_id, offer, token):
    slug = "late-" + uuid4().hex[:10]
    first_source, late_source = f"{slug}-a", f"{slug}-b"
    person = int(expect(200, "auth/telegram/link", session=buyer)[1]["telegramId"])

    def command(action, **fields):
        return expect(200, "funnels", {"action": action, **fields}, owner)[1]

    saved = command("save", slug=slug, expectedRevision=0, draft={
        "title": "Поздняя доставка входа",
        "material": {"title": "Памятка", "content": MATERIAL_TEXT},
        "first": "welcome",
        "steps": [{"id": "welcome", "text": "Вводный шаг", "delaySeconds": 0}],
    })
    version = command("publish", slug=slug, expectedRevision=saved["revision"])["versionId"]
    for source in (first_source, late_source):
        command("entry", source=source, versionId=version)

    def marked_entry(source, stamp):
        update_id = next(updates)
        queued = update(person, "/start f_" + source, update_id=update_id, date=stamp)
        assert queued["kind"] == "queued"
        assert tick().get("document") == MATERIAL_TEXT
        return str(update_id)

    late_stamp = int(time()) - 2
    first_update = marked_entry(first_source, late_stamp - 1)
    update(person,"/subscribe")
    assert tick().get("text") == "Вводный шаг"
    order = str(uuid4())
    expect(200, "commerce/orders", {"id": order, "offer": offer}, buyer)
    sale = attempt(buyer, order, AMOUNT, "test")
    assert notify(sale) == (200, "OK")

    late_update = marked_entry(late_source, late_stamp)
    plain_update, plain_stamp = next(updates), int(time())
    plain = update(person, "/start", update_id=plain_update, date=plain_stamp)
    assert plain["method"] == "sendMessage" and plain["platform"] and "Войти через Telegram" in plain["text"] and "подтверди вход здесь" in plain["text"]
    recent = expect(200, "courses/knowledge?filter=recent", session=buyer)[1]["cards"]
    assert not any(row["title"] == "Пробный урок" for row in recent)
    same_file = [row for row in recent if row.get("source") in (late_source, first_source)]
    assert len(same_file) == 1 and same_file[0]["source"] == late_source
    assert recent[0] == same_file[0]

    events, _ = history(bearer=token)
    purchase = only(events, "purchase.confirmed", account=account_id, order=order)
    first = only(events, "bot.entered", update=first_update, source=first_source, version=version)
    late = only(events, "bot.entered", update=late_update, source=late_source, version=version)
    unmarked = only(events, "bot.entered", update=str(plain_update), contact=late["objects"]["contact"])
    assert first["objects"]["contact"] == late["objects"]["contact"]
    assert unmarked["objects"].get("source") is None and unmarked["objects"].get("version") is None
    for entry, stamp in ((first, late_stamp - 1), (late, late_stamp), (unmarked, plain_stamp)):
        assert event_time(entry["occurredAt"]) == datetime.fromtimestamp(stamp, timezone.utc)
    assert events.index(first) < events.index(purchase) < events.index(late)
    assert event_time(late["occurredAt"]) < event_time(purchase["occurredAt"])
    late_delivery = only(events, "delivery.delivered", entryUpdate=late_update,
                         contact=late["objects"]["contact"])
    assert event_time(late_delivery["occurredAt"]) >= event_time(purchase["occurredAt"])
    assert purchase["objects"]["timeBasis"] == "platformConfirmation"
    assert purchase_sources(events, offer)[order] == [first_source, late_source]
    return {"lateMarkedEntry": True, "plainEntry": True}


def verify_direct_lesson_targets(owner, buyer, account_id, course, lesson, token):
    def command(action, **fields):
        return expect(200, "courses", {"action": action, **fields}, owner)[1]

    second = command("create", title="Программа с общим уроком")["id"]
    saved = command("save", courseId=second, version=1, entries=[{"id": str(uuid4()), "materialId": lesson}])
    command("publishProgramme", courseId=second, version=saved["version"])

    def direct_lesson():
        _, before = history(bearer=token)
        assert expect(200, f"lessons/{lesson}", session=buyer)[1]["material"]["id"] == lesson
        visits, _ = history(after=before, bearer=token)
        return only(visits, "lesson.opened", lesson=lesson, account=account_id)["objects"]

    assert direct_lesson()["targets"] == [{"kind": "course", "id": course}]
    sale = checkout(owner, buyer, second, AMOUNT + 2)
    assert notify(sale) == (200, "OK")
    wait(lambda: order_row(buyer, sale["order"])["issued"])

    ambiguous = direct_lesson()
    assert "course" not in ambiguous
    assert sorted(ambiguous["targets"], key=lambda item: item["id"]) == [
        {"kind": "course", "id": target} for target in sorted((course, second))
    ]
    return {"singleCourse": True, "multipleCourses": True}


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
    offer = publish_test_offer({
        "title": "Курс и практикум", "amount": AMOUNT, "parts": [
            {"kind": "course", "id": course, "title": "Основы композиции", "days": None},
            {"kind": "community", "id": TARGET, "title": "Практикум", "days": 30},
        ],
    }, owner)["id"]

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
    update(user,"/subscribe")
    welcome = tick()
    assert welcome.get("text") == "Вводный шаг" and welcome.get("chat") == str(user)
    last_update, last_file = enter(user, last_start)
    assert tick()["kind"]=="idle"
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

    files = expect(200, "courses/library", session=buyer)[1]["botFiles"]
    assert {item["content"] for item in files} == {first_file["document"], last_file["document"]}
    assert expect(200, "courses/library", session=other)[1]["botFiles"] == []
    recent = expect(200, "courses/knowledge?filter=recent", session=buyer)[1]["cards"]
    assert [r["source"] for r in recent] == [last_source, first_source]
    assert all(r["file"] and "content" not in r for r in recent)
    assert expect(200, "courses/knowledge?filter=recent", session=other)[1]["cards"] == []
    home, library_page = http("/", cookie=buyer), http("/courses/library?filter=received", cookie=buyer)
    general = http("/courses/library", cookie=buyer)
    for row in recent:
        assert f'href="/courses/library?filter=received#file-{row["id"]}"' in home
        assert f'id="file-{row["id"]}"' in library_page
        assert f'file-{row["id"]}' not in general
        assert f'file-{row["id"]}' not in http("/courses/library?filter=received", cookie=other)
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
    _, visit = expect(200, lesson_page.removeprefix("/") + "/progress", {"visit": True}, buyer)
    UUID(visit["visitId"])

    def membership():
        rows = expect(200, community_path, session=buyer)[1]["rows"]
        return next(row["state"] for row in rows if row["id"] == TARGET)

    prejoin, prejoin_cursor = history(cookie=owner)
    assert not select(prejoin, "community.joined", account=buyer_id, community=TARGET)
    issued_invitation = expect(200, invite_path, {}, buyer)[1]
    assert issued_invitation["state"] == "outside"
    invitation = issued_invitation["url"]
    join_update = next(updates)
    join_date = int(time())

    def expire_approved_invitation():
        # Shift only the invitation clock after the worker has approved the real join request.
        return sql("""
            UPDATE community_invitations AS invitation SET expires=now()
            FROM community_join_requests AS request
            WHERE request.bot='controlled' AND request.update_id=:'update'
              AND request.digest=invitation.digest AND request.approved AND NOT request.finished
            RETURNING invitation.expires
            """, update=join_update)

    # Hold only the member response. The pre-approval outside observation and
    # Telegram's acknowledgement must reach the worker before the expiry is shifted.
    hold = "/tmp/community-member-hold-" + str(user)
    output("docker", "exec", bot, "touch", hold)
    try:
        assert join(invitation, user, join_update, date=join_date)
        assert not join(invitation, user, join_update, date=join_date)
        wait(lambda: subprocess.run(["docker","exec",bot,"test","-f",hold+".started"]).returncode == 0)
        expired_at = event_time(expire_approved_invitation())
    finally:
        output("docker", "exec", bot, "rm", "-f", hold, hold+".started")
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

    # The owner's projection can be rebuilt after a refund. The feed key cannot
    # access author operations and repeated manual totals never add together.
    contact_path = "events/contact?contact=" + contact
    for path in ("events/report", contact_path):
        http("/api/v1/" + path, code=401)
        http("/api/v1/" + path, cookie=buyer, code=403)
        http("/api/v1/" + path, bearer=token, code=403)
    views = {"source": first_source, "views": 123}
    expect(403, "events/views", views, buyer)
    expect(400, "events/views", dict(views, views=-1), owner)
    expect(400, "events/views", dict(views, source=unknown), owner)
    for _ in range(2):
        expect(200, "events/views", views, owner)
    report = expect(200, "events/report", session=owner)[1]
    assert report == expect(200, "events/report", session=owner)[1]
    sources = {r["source"]: r for r in report["bySource"]}
    assert sources[first_source]["views"] == 123 and sources[last_source]["views"] is None
    assert sources[first_source]["uniqueStarts"] == 2
    orders = [r for r in report["orders"] if r["order"] in (order, other_order)]
    assert len(orders) == 2
    assert {"order": order, "first": first_source, "last": last_source} in orders
    assert {"order": other_order, "first": None, "last": None} in orders
    assert report["refunds"] >= 1
    timeline = expect(200, contact_path, session=owner)[1]["events"]
    only(timeline, "refund.confirmed", order=order)
    assert not select(timeline, "purchase.confirmed", order=other_order)
    assert first_source in http("/author/events/report", cookie=owner)
    assert order in http("/author/" + contact_path, cookie=owner)
    observed, tail = history(after=tail, bearer=token)
    assert select(observed, "video.views_recorded", **views)
    serialized = json.dumps([events, report, timeline], ensure_ascii=False)
    for secret in (token, buyer_email, other_email, str(user), str(user + 1), link_token,
                   sale["reference"], unattributed_sale["reference"], *private_fiscal, *private_refund,
                   invitation, LESSON_TEXT, MATERIAL_TEXT, REMINDER, unknown):
        assert secret not in serialized, "Event feed exposed data outside the public contract"
    # A signed-in buyer follows a placement directly, without opening the bot.
    _, direct = account()
    direct_id = expect(200, "account", session=direct)[1]["accountId"]
    placement = "post-" + suffix
    author("funnels", "entry", source=placement, versionId=first_version)
    assert "Курс и практикум" in http(f"/offers/{offer}?{urlencode({'source': placement})}", cookie=direct)
    direct_sale = reserve(direct, "test")
    direct_order = direct_sale["order"]
    assert notify(direct_sale) == (200, "OK")
    direct_events, tail = history(after=tail, bearer=token)
    assert not select(direct_events, "account.linked", account=direct_id)
    assert not select(direct_events, "bot.entered", source=placement)
    visit = only(direct_events, "offer.opened", account=direct_id, offer=offer, linkSource=placement)
    confirmed = only(direct_events, "purchase.confirmed", account=direct_id, order=direct_order, offer=offer)
    assert direct_events.index(visit) < direct_events.index(confirmed)
    direct_report = expect(200, "events/report", session=owner)[1]
    assert {"order": direct_order, "first": placement, "last": placement} in direct_report["orders"]
    assert {"order": other_order, "first": None, "last": None} in direct_report["orders"]
    direct_source, = [row for row in direct_report["bySource"] if row["source"] == placement]
    assert direct_source["uniqueStarts"] == 0 and direct_source["offerOpens"] == 1

    # A marked contact connects only after the order, before its bank confirmation.
    _, late_buyer = account()
    late_order = str(uuid4())
    expect(200, "commerce/orders", {"id": late_order, "offer": offer}, late_buyer)
    late_sale = attempt(late_buyer, late_order, AMOUNT, "test")
    proof, link = begin("link", late_buyer)
    start(user + 1, link)
    decide(user + 1, proof)
    expect(200, "auth/telegram/complete", proof, late_buyer)
    assert notify(late_sale) == (200, "OK")
    late_history, tail = history(bearer=token)
    assert purchase_sources(late_history, offer)[late_order] == []
    early_refund = verify_early_refund(owner, buyer, course, token, tail)
    replacement = verify_membership_replacement(other, other_email, other_id, course, token,
                                                early_refund["cursor"])
    delayed_course = publish_sample_course(owner, "Следующий курс")
    delayed_offer = publish_test_offer({"title":"Следующий курс", "amount":AMOUNT,
        "parts":[dict(kind="course",id=delayed_course,title="Следующий курс",days=None)]},owner)["id"]
    delayed = verify_delayed_entry(owner, other, other_id, delayed_offer, token)
    direct_lesson = verify_direct_lesson_targets(owner, other, other_id, course, lesson, token)
    admission_rechecked = verify_admission_after_refund(owner, offer, invite_path)
    assert verify_admission_after_refund(owner, offer, invite_path, during_observation=True)
    return {"result": "PASS", "revision": revision, "provider": "controlled",
            "eventCount": len(events), "cursor": tail, "purchases": len(purchases),
            "refunds": 1, "grossKopecks": charged, "netKopecks": charged - refunded,
            "earlyBankRefund": early_refund, "membershipReplacement": replacement,
            "telegramEntryTiming": delayed, "directLessonTargets": direct_lesson,
            "admissionRecheckedAfterRefund": admission_rechecked}


def main():
    verify_attribution_order()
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
