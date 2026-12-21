"""A single synthetic person from two placements to registration, payment and return."""
from datetime import datetime, timedelta, timezone
from http.cookiejar import CookieJar
import json
import os
from urllib.parse import parse_qs, urlparse
from urllib.request import build_opener, HTTPCookieProcessor
from uuid import uuid4

from club_terms_fixture import configure_club
from identity_fixture import account, begin, expect, output, revision, sql, status, update, user, web
from support_bank_fixture import attempt, notify, order_row, setup, wait

assert os.getenv("TEST_LIGHT_STAND") == "1"
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]
suffix = uuid4().hex[:12]
first, last = "video-" + suffix, "post-" + suffix
owner_email, owner = account()
amount = 48000


def author(path, action, **fields):
    return expect(200, path, dict(action=action, **fields), owner)[1]


def telegram(text=None, callback=False):
    if text:
        return update(user, text, callback)
    return json.loads(output("docker", "exec", "-i", api, "node", "dist/apps/telegram/controlled.js", "tick"))


def cohort(snapshot, month):
    return next((row for row in snapshot["cohorts"] if row["month"] == month),
                dict(active=0, repeatBuyers=0))


def report():
    return expect(200, "events/report", session=owner)[1]


def pay(offer, buyer):
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer), buyer)
    payment = attempt(buyer, order, amount, "test")
    assert notify(payment) == notify(payment) == (200, "OK")
    wait(lambda: order_row(buyer, order)["issued"])
    assert order_row(buyer, order)["payments"] == 1
    return order


def journey():
    setup()
    before = report()
    course = author("courses", "create", title="Мастерская")["id"]
    material = author("courses", "addLesson", courseId=course, version=1, title="Памятка",
                      text="Подготовь три примера.", publish=True)["materialId"]
    locked = author("courses", "addLesson", courseId=course, version=2, title="Для клуба",
                    text="Пример разбора.", publish=True)["materialId"]
    author("courses", "publishProgramme", courseId=course, version=3)
    lesson = "courses/"+course+"/lessons/"+locked
    author("courses/club", "include", kind="course", id=course)
    draft = dict(title="Приглашение", material=dict(publicationId=material), first="invite",
                 steps=[dict(id="invite", text="Отправь /start workshop", delaySeconds=0)])
    author("funnels", "save", slug=first, expectedRevision=0, draft=draft)
    version = author("funnels", "publish", slug=first, expectedRevision=1)["versionId"]
    for source in (first, last):
        author("funnels", "entry", source=source, versionId=version)
        assert telegram("/start f_" + source)["kind"] == "queued"
        link = next(line for line in telegram()["text"].splitlines() if line.startswith(web))
        assert urlparse(link).netloc == urlparse(web).netloc
        guest = build_opener(HTTPCookieProcessor(CookieJar()))
        assert "Подготовь три примера" in guest.open(link).read().decode()
        if source == first:
            telegram("/subscribe")
            assert telegram()["text"] == "Отправь /start workshop"
    assert telegram()["kind"] == "idle"
    offer = expect(200, "commerce/offers", dict(title="Клуб", amount=amount, parts=[
        dict(kind="club", id="00000000-0000-4000-8000-000000000040", title="Клуб", days=None, months=6)
    ]), owner)[1]["id"]
    at = datetime.now(timezone.utc) + timedelta(days=1)
    author("workshop", "schedule", slug=first, title="Разбор примеров", liveUrl="https://meeting.example.test",
           offerId=offer, startsAt=at.isoformat(), endsAt=(at+timedelta(hours=1)).isoformat(), windowHours=48)
    telegram("/start workshop")
    token = parse_qs(urlparse(telegram()["text"].splitlines()[-1]).fragment)["token"][0]
    expect(200, "workshop", dict(action="register", slug=first, token=token, choice="replay"))
    sql("UPDATE funnels.workshop SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour' WHERE slug=:'s'", s=first)
    author("workshop", "record", slug=first, version=1, replayUrl="https://recording.example.test/archive")
    for target in ("replay", "offer"):
        result = expect(200, "workshop", dict(action="open", slug=first, target=target, token=token))[1]
        assert result["url"] == ("https://recording.example.test/archive" if target=="replay" else "/offers/"+offer)
    _, buyer = account()
    proof, challenge = begin("link", buyer)
    assert telegram("/start " + challenge)["kind"] == "prompt"
    telegram("approve:" + proof["attemptId"], callback=True)
    expect(200, "auth/telegram/complete", proof, buyer)
    workshop = expect(200, "workshop", dict(action="list"), buyer)[1]
    assert next(item for item in workshop["items"] if item["slug"]==first)["registration"]["choice"]=="replay"
    expect(200, "commerce/offers/"+offer, session=buyer)
    expect(403, lesson, session=buyer)
    one = pay(offer, buyer)
    expect(200, lesson, session=buyer)
    month = sql("SELECT to_char(paid_at AT TIME ZONE 'UTC','YYYY-MM') FROM commerce_purchases WHERE order_id=:'o'", o=one)
    initial = cohort(before, month)
    assert cohort(report(), month)["active"] == initial["active"] + 1
    sql("""UPDATE access_club_periods SET paid_at=now()-interval '7 months' WHERE purchase_id=:'p';
           UPDATE access_purchase_rights SET expires_at=now()-interval '1 month' WHERE purchase_id=:'p'""", p=one)
    assert cohort(report(), month)["active"] == initial["active"]
    expect(403, lesson, session=buyer)
    expect(200, "lessons/"+material, session=buyer)
    two = pay(offer, buyer)
    expect(200, lesson, session=buyer)
    assert sql("SELECT expires_at<now() FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='club'", o=one)=="t"
    assert sql("""SELECT r.expires_at=p.paid_at+interval '6 months' FROM access_purchase_rights r
                  JOIN commerce_purchases p ON p.order_id=r.purchase_id WHERE p.order_id=:'o' AND r.kind='club'""", o=two)=="t"
    after = report()
    assert cohort(after, month)["active"] == initial["active"] + 1
    assert cohort(after, month)["repeatBuyers"] == initial["repeatBuyers"] + 1
    cursor = "0"
    while True:
        page = expect(200, "events?limit=100&after=" + cursor, session=owner)[1]
        assert page["events"]
        contacts = {e["objects"]["contact"] for e in page["events"]
                    if e["type"]=="bot.entered" and e["objects"].get("source")==first}
        if contacts:
            contact, = contacts
            break
        cursor = page["nextCursor"]
    events = expect(200, "events/contact?contact="+contact, session=owner)[1]["events"]
    for kind in ("workshop.registered", "workshop.replay_clicked"):
        assert [e["objects"]["workshop"] for e in events if e["type"]==kind] == [first]
    assert {e["objects"]["order"] for e in events if e["type"]=="purchase.confirmed"} == {one, two}
    assert after["uniqueStarts"] == before["uniqueStarts"]+1
    assert after["repeatPayments"] == before["repeatPayments"]+1
    workshop, = [w for w in after["workshops"] if w["workshop"]==first]
    assert workshop["registrations"] == workshop["replay"] == workshop["replayClicks"] == workshop["offerClicks"] == 1
    assert workshop["attendees"] is None and workshop["viewers"] is None
    orders = [row for row in after["orders"] if row["order"] in (one, two)]
    assert len(orders)==2 and all(r["first"]==first and r["last"]==last for r in orders)
    assert after == report()
    print(json.dumps(dict(revision=revision, result="PASS", controlled=True, placements=2,
                          contacts=1, registrations=1, replayClicks=1, viewers=None, purchases=2,
                          repeatPayments=1, duplicatedBankNotifications=True)))


output(*role, "grant", data=owner_email)
try:
    configure_club(owner)
    journey()
finally:
    output(*role, "revoke", data=owner_email)
