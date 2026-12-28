"""A workshop registration never grants a closed live session."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4
import json
from club_terms_fixture import configure_club
from cabinet_fixture import account, expect, output, revision, sql, status

email, author = account()
_, student = account()
_, outsider = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
slug = "may-" + uuid4().hex
def call(action, session=student, code=200, **args):
    return expect(code, "workshop", dict(action=action, **args), session)[1]
def times(days):
    at = datetime.now(timezone.utc) + timedelta(days=days)
    return dict(startsAt=at.isoformat(timespec="seconds"), endsAt=(at+timedelta(hours=1)).isoformat(timespec="seconds"))
def item():
    return next(i for i in call("list")["items"] if i["slug"] == slug)
def shift(start, end):
    sql("""UPDATE funnels.workshop SET starts_at=now()+:'start'::interval, ends_at=now()+:'end'::interval WHERE slug=:'slug'""",
        start=start, end=end, slug=slug)

output(*role, "grant", data=email)
try:
    configure_club(author)
    offer = expect(200, "commerce/offers", dict(title="Клуб", amount=490000, parts=[
        dict(kind="club", id="00000000-0000-4000-8000-000000000040", title="Клуб", days=None, months=6)
    ]), author)[1]["id"]
    call("wait", code=400, emailBackup=True)
    call("wait")
    assert call("list")["waiting"] is True
    call("leave")
    assert call("list")["waiting"] is False
    call("wait")
    meeting = "https://meet.example/" + uuid4().hex
    details = dict(slug=slug,title="Открытый разбор",liveUrl=meeting,offerId=offer,**times(2))
    call("schedule", code=403, **details)
    call("schedule", author, 400, **{**details, "offerId":str(uuid4())})
    call("schedule", author, **details)
    assert meeting not in json.dumps(call("list", None))
    for _ in range(2):
        call("register", slug=slug, choice="live")
    assert call("list")["waiting"] is False
    call("leave", slug=slug)
    assert item()["registration"] is None
    call("register", slug=slug, choice="live")
    call("register", slug=slug, choice="replay")
    assert item()["registration"] == {"choice": "replay"}
    call("reschedule", author, slug=slug, version=1, **times(3))
    call("reschedule", author, 409, slug=slug, version=1, **times(4))
    assert item()["version"] == 2 and item()["registration"]["choice"] == "replay"
    call("open", code=409, slug=slug, target="live")
    shift("-10 minutes", "50 minutes")
    call("open", outsider, 409, slug=slug, target="live")
    assert call("open", slug=slug, target="live")["url"] == meeting
    closed = str(uuid4())
    expect(200, "courses", dict(action="live", command=dict(action="schedule", id=closed,
        audience={"club":True}, title="Закрытая встреча", at=times(3)["startsAt"],
        link="https://meet.example/private")), author)
    assert expect(200, "courses/live", session=student)[1]["items"] == []
    expect(404, "courses/live/" + closed, session=student)
    expect(401, "courses/live/" + closed)
    call("open", code=409, slug=slug, target="offer")
    shift("-2 hours", "-1 hour")
    replay = "https://video.example/" + uuid4().hex
    call("record", author, slug=slug, version=2, replayUrl=replay)
    assert call("open", slug=slug, target="replay")["url"] == replay
    assert call("open", slug=slug, target="offer")["url"] == "/offers/" + offer
    shift("-74 hours", "-73 hours")
    for target in ["offer", "replay"]:
        call("open", code=409, slug=slug, target=target)
    call("register", code=409, slug=slug, choice="replay")
    cursor, events = "0", []
    while True:
        page = expect(200, "events?limit=100&after=" + cursor, session=author)[1]
        if not page["events"]:
            break
        events.extend(e["type"] for e in page["events"] if e["objects"].get("workshop")==slug)
        cursor = page["nextCursor"]
    assert events.count("workshop.registered") == 2 and events.count("workshop.cancelled") == 1
    assert all("workshop."+k+"_clicked" in events for k in ["live","replay","offer"])
    print(json.dumps({"revision": revision, "events": events, "closed": True}))
finally:
    output(*role, "revoke", data=email)
