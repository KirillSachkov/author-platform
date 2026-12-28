"""Compare cookie-authorized cabinet requests with restricted MCP calls."""

from datetime import datetime, timezone, timedelta
from pathlib import Path
from uuid import uuid4
import json
from base64 import b64decode, b64encode
from hashlib import sha256
from urllib.request import Request, urlopen
from cabinet_fixture import account, expect, report, revision, sql, web
from club_terms_fixture import edition


def uid():
    return str(uuid4())


async def request(client, tool, action=None, error=None, **fields):
    args = {"command": {"action": action, **fields}} if action else {}
    result = await client.call_tool(tool, args)
    view = result.structuredContent
    assert bool(result.isError) == (error is not None), (
        tool,
        action,
        error,
        view and view.get("error"),
    )
    assert isinstance(view, dict), (tool, action, "missing response")
    if error:
        assert view.get("error") == error, (tool, action, view.get("error"))
    return view


async def denied(client, tool, action, **fields):
    fields.setdefault("error", "permission_required")
    await request(client, tool, action, **fields)


async def original(writer, owner, kind, path, **target):
    with urlopen(
        Request(web + "/api/v1/" + path, headers={"Cookie": owner}), timeout=10
    ) as response:
        content = response.read()
        mime = response.headers.get_content_type()
    buf = bytearray()
    while True:
        part = await request(writer, "attachments", kind, offset=len(buf), **target)
        assert part["offset"] == len(buf) and part["mime"] == mime
        assert part["bytes"] == len(content) and part["sha256"] == sha256(content).hexdigest()
        buf.extend(b64decode(part["data"], validate=True))
        if part["nextOffset"] is None:
            break
        assert part["nextOffset"] == len(buf) and len(buf) < len(content)
    assert buf == content
    await request(writer, "attachments", kind, offset=len(buf), error="invalid_offset", **target)


def comparison(editor, owner):
    def cabinet(path, body=None, code=200):
        return expect(code, path, body, owner)[1]

    async def same(tool, path, action, **fields):
        response = await request(editor, tool, action, **fields)
        assert response == cabinet(path, dict(action=action, **fields)), (tool, action)
        return response

    return cabinet, same


async def exercise(writer, editor, publisher, owner, srv):
    cabinet, same = comparison(editor, owner)
    # Both clients and the browser observe and edit one versioned object.
    material = await request(writer, "material_draft", "create", title="Секрет черновика")
    mid = material["id"]

    def text(value):
        return dict(kind="text", style="heading", text=value)

    await request(writer, "material_draft", "append", materialId=mid, body=text("Свет"))
    saved = await same("material_draft", "materials", "read", materialId=mid)
    block = saved["draft"]["blocks"][0]
    edit = dict(materialId=mid, blockId=block["id"], version=block["version"])
    cabinet("materials", dict(action="edit", body=text("Тень"), **edit))
    conflict = await request(
        writer, "material_draft", "edit", body=text("Против света"), error="block_conflict", **edit
    )
    assert conflict["draft"]["blocks"][0]["body"] == text("Тень")
    attached = await request(
        writer,
        "material_draft",
        "upload",
        materialId=mid,
        mime="application/octet-stream",
        data="c3ludGhldGlj",
    )
    recovered = conflict["draft"]["blocks"][0]
    await request(
        writer,
        "material_draft",
        "edit",
        body=text("Свет и тень"),
        materialId=mid,
        blockId=recovered["id"],
        version=recovered["version"],
    )
    attachment = dict(kind="file", text="Тень.txt", assetId=attached["assetId"])
    await request(writer, "material_draft", "append", materialId=mid, body=attachment)
    assert (await same("material_draft", "materials", "read", materialId=mid))["draft"]["blocks"][
        -1
    ]["body"] == attachment
    asset = attached["assetId"]
    await original(
        writer, owner, "material", f"materials/{mid}/assets/{asset}", materialId=mid, assetId=asset
    )
    await request(
        writer, "attachments", "material", materialId=uid(), assetId=asset, error="not_found"
    )
    await denied(writer, "material_draft", "video_status", materialId=mid, blockId=uid())

    created = await request(writer, "programme", "create", title="Контраст")
    course = created["id"]
    change = dict(courseId=course, version=created["version"], title="Свет в кадре")
    live = await request(writer, "programme", "rename", **change)
    failure = cabinet("courses", dict(action="rename", **change), 409)
    await request(editor, "programme", "rename", **change, error=failure["error"])
    assert (await same("programme", "courses", "read", courseId=course))["course"] == {
        **live,
        "renamed": True,
        "coverChanged": False,
    }
    saved = await request(
        writer,
        "programme",
        "save",
        courseId=course,
        version=live["version"],
        entries=[dict(id=uid(), materialId=mid)],
    )
    await denied(writer, "programme", "publishProgramme", courseId=course, version=saved["version"])
    await request(
        editor, "programme", "publishProgramme", courseId=course, version=saved["version"]
    )
    assert (await same("programme", "courses", "read", courseId=course))["course"]["published"]
    recording = await session_recording(editor, publisher, course, same)
    await same("programme", "courses", "list")
    assert await request(writer, "programme", "published") == cabinet("courses?published=1")
    controller = cabinet("courses/club")
    content = await request(writer, "club", "contents")
    assert content == {"author": True, "items": controller["items"]}
    assert any(item["id"] == course for item in content["items"])
    # The stand may be completely empty or shared with earlier controlled cases.
    # Bookmark only this client's own publication.
    second = await request(writer, "material_draft", "create", title="Ясный кадр")
    last = second["id"]
    await request(
        publisher, "programme", "publishLessons", lessons=[dict(materialId=last, version=1)]
    )
    library = await request(writer, "material_draft", "library")
    cards = library["cards"]
    assert next(item for item in cards if item["id"] == recording)["live"]
    assert library == cabinet("courses/knowledge?author=1")
    assert all(
        not {"saved", "recent", "received", "repeat", "fresh"} & row.keys()
        and "position" not in row.get("fact", {})
        for row in cards
    )
    assert [row["id"] for row in cards if row["id"] in (recording, last)] == [recording, last]
    cabinet("lessons/" + last + "/bookmark", dict(saved=True))
    try:
        assert cabinet("courses/knowledge")["cards"][0]["id"] == last
        assert library == cabinet("courses/knowledge?author=1")
        assert await request(writer, "material_draft", "library") == library
    finally:
        cabinet("lessons/" + last + "/bookmark", dict(saved=False))

    collection = await request(writer, "club", "create", kind="collection", title="Свет")
    assert any(
        entry["id"] == collection["id"]
        for entry in (await same("club", "courses/club/guides", "list"))["guides"]
    )
    draft = {
        "title": "Один шаг",
        "first": "one",
        "material": {"title": "Проба", "content": "Луч"},
        "steps": [{"id": "one", "text": "Тень", "delaySeconds": 0}],
    }
    slug = "light_" + uuid4().hex[:8]
    await request(writer, "funnel", "save", slug=slug, expectedRevision=0, draft=draft)
    assert (await same("funnel", "funnels", "preview", slug=slug))["draft"] == draft
    await denied(writer, "funnel", "publish", slug=slug, expectedRevision=1)
    published = await request(editor, "funnel", "publish", slug=slug, expectedRevision=1)
    source = "proof_" + uuid4().hex[:8]
    entry = await request(
        editor, "funnel", "entry", source=source, versionId=published["versionId"]
    )
    assert entry["botUrl"].endswith("?start=f_" + source)
    sources = (await same("funnel", "funnels", "list"))["sources"]
    assert [row for row in sources if row["source"] == source] == [
        dict(source=source, versionId=published["versionId"], starts=0, fresh=0, returning=0,
             delivered=0, opened=0, subscriptions=0, stops=0)
    ]
    assert entry == cabinet(
        "funnels", dict(action="entry", source=source, versionId=published["versionId"])
    )
    await same("funnel", "funnels", "list")
    # A draft grant cannot request an audience, trial, final approval or dispatch.
    media = (
        await request(
            writer,
            "funnel",
            "uploadMedia",
            name="Студия.txt",
            kind="document",
            data=b64encode(b"light" * 24000).decode(),
        )
    )["asset"]
    media_id = media["id"]
    await original(writer, owner, "message", f"funnels/media/{media_id}", assetId=media_id)
    await request(writer, "attachments", "message", assetId=uid(), error="media_not_found")
    post_id = uid()
    send_at = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat().replace("+00:00", "Z")
    content = dict(
        title="Свет в студии",
        target={"kind": "channel"},
        sendAt=send_at,
        body={"text": "Дневная съёмка"},
    )
    version = dict(id=post_id, expectedRevision=1)
    saved = await request(
        writer, "funnel", "compose", id=post_id, expectedRevision=0, draft=content
    )
    assert saved["revision"] == 1
    assert (await same("funnel", "funnels", "message", id=post_id))["draft"] == content
    await denied(writer, "funnel", "review", **version)
    await denied(writer, "funnel", "trial", target="preview", operationId=uid(), **version)
    proof = await request(editor, "funnel", "review", **version)
    assert proof["draft"] == content
    send = dict(**version, approval=proof["approval"], operationId=uid(), confirmed=True)
    await denied(writer, "funnel", "confirm", **send)
    approved = await request(editor, "funnel", "confirm", **send)
    assert approved["operationId"] == send["operationId"]
    assert (await same("funnel", "funnels", "status", operationId=send["operationId"]))[
        "deliveries"
    ] == {"pending": 1}
    assert approved == cabinet("funnels", dict(action="confirm", **send))
    await denied(writer, "funnel", "cancelMessage", **version)
    await denied(
        writer,
        "funnel",
        "compose",
        **version,
        draft={**content, "title": "Правка после подтверждения"},
    )
    current = await same("funnel", "funnels", "message", id=post_id)
    assert current["operation"] == send["operationId"] and current["draft"] == content
    assert (await same("funnel", "funnels", "status", operationId=send["operationId"]))[
        "deliveries"
    ] == {"pending": 1}
    await request(editor, "funnel", "cancelMessage", **version)
    assert (await same("funnel", "funnels", "status", operationId=send["operationId"]))[
        "deliveries"
    ] == {"suppressed": 1}
    news = dict(
        title="Свет",
        text="Занятие в студии",
        audience=dict(courseId=course),
        notify=True,
        publish=True,
        operationId=uid(),
    )
    await denied(writer, "programme", "reviewAnnouncement", **news)
    news_review = await request(editor, "programme", "reviewAnnouncement", **news)
    assert news_review["approval"]["destination"] == course
    await denied(
        writer, "programme", "announce", approval=news_review["approval"], confirmed=True, **news
    )
    await denied(writer, "programme", "pinAnnouncement", id=news["operationId"], pinned=False)

    await same("support", "support", "list")
    await same("support", "support", "preferences")
    await same("support", "support", "students", query="example.test")
    assert await request(editor, "settings", "announcements") == cabinet("courses/announcements")
    # Only the latest 100 calls are visible. Capture the earlier permission
    # refusals through MCP before the sales and reporting checks can displace them.
    earlier = (await request(editor, "settings", "history"))["history"]
    await enrollment(writer, editor, owner, cabinet)
    await club_contracts(writer, editor, publisher, cabinet, same)
    await sales(writer, editor, cabinet, srv, course)
    await same("workshop", "workshop", "list")
    await reports(editor, cabinet, source)
    await crm(editor, owner, source)
    return earlier


async def session_recording(editor, publisher, course, same):
    material = await request(editor, "material_draft", "create", title="Запись эфира")
    mid = material["id"]
    await request(
        publisher, "programme", "publishLessons", lessons=[dict(materialId=mid, version=1)]
    )
    session = uid()
    start = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    async def live(client, action, **kw):
        return await request(
            client, "programme", "live", command=dict(action=action, id=session, **kw)
        )

    await live(
        publisher,
        "schedule",
        audience=dict(courseId=course),
        title="Проверка прав",
        at=start,
        link="https://example.test/event",
    )

    async def read():
        data = await same("programme", "courses", "live", command={"action": "list"})
        return next(x for x in data["items"] if x["id"] == session)

    await denied(publisher, "settings", "reminder", id=session, enabled=True)
    for enabled in (True, False):
        assert await request(editor, "settings", "reminder", id=session, enabled=enabled) == dict(
            enabled=enabled
        )
        assert (await read())["remind"] is enabled
    await live(publisher, "start", version=1, notify=False)
    await request(editor, "settings", "reminder", id=session, enabled=True, error="not_found")
    record = dict(action="record", id=session, version=2, materials=[mid])
    await denied(publisher, "programme", "live", command=record)
    before = await read()
    assert before["started"] and before["materials"] == [] and before["version"] == 2
    await request(editor, "programme", "live", command=record)
    after = await read()
    assert after["materials"] == [mid] and after["version"] == 3
    return mid


async def club_contracts(writer, editor, publisher, cabinet, same):
    # Exercise a recorded mandate without issuing a purchase or contacting an acquirer.
    path = "commerce/club-terms"
    assert (await request(writer, "sales", "clubTerms"))["document"] == cabinet(path)
    document = edition()
    for limited in [writer, publisher]:
        await denied(limited, "sales", "setClubTerms", document=document)
    assert await request(editor, "sales", "setClubTerms", document=document) == {"edition": 1}
    assert (await request(writer, "sales", "clubTerms"))["document"] == cabinet(path) == document
    other = dict(document, offer="Подмена")
    await request(
        editor, "sales", "setClubTerms", document=other, error=cabinet(path, other, 409)["error"]
    )
    email, buyer = account()
    owner = expect(200, "account", session=buyer)[1]["accountId"]
    order, parent = uid(), uid()
    sql(
        """
      WITH ordered AS (INSERT INTO commerce_orders (id,account_id,email,offer_id,title,amount,currency,parts)
        VALUES (:'order',:'owner',:'email',gen_random_uuid(),'Клуб',53000,'RUB',
         '[{"kind":"club","id":"00000000-0000-4000-8000-000000000040","title":"Клуб","months":1,"days":null,"recurring":true}]')
        RETURNING id),
      payment AS (INSERT INTO commerce_attempts (id,order_id,connection,method,status)
        SELECT :'parent',id,'tbank','card-parent','pending' FROM ordered RETURNING id)
      INSERT INTO commerce_club_consents (parent_attempt,account_id,terminal,amount,agreed_date)
        SELECT id,:'owner','synthetic36',53000,current_date FROM payment
    """,
        order=order,
        owner=owner,
        email=email,
        parent=parent,
    )

    async def binding():
        detail = await same("support", "support", "read", id=order, clubTerms=True)
        return next(x for x in detail["attempts"] if x["id"] == parent)["binding"]

    fields = dict(id=order, parent=parent, receivedByEmail=True)
    await denied(writer, "support", "refuseCharges", **fields)
    await request(editor, "support", "refuseCharges", **dict(fields, id=uid()), error="not_found")
    assert not (await binding())["prohibited"]
    result = await request(editor, "support", "refuseCharges", **fields)
    assert result == cabinet("support", dict(action="refuseCharges", **fields))
    assert result["prohibited"] and (await binding())["prohibited"]


async def enrollment(writer, editor, owner, cabinet):
    """Every action about sales windows once. The scenario itself is in sales-window-stand."""

    def shown():
        view = cabinet("commerce/club-windows", dict(action="state"))
        return {key: value for key, value in view.items() if key != "now"}

    async def call(action, **fields):
        return await request(editor, "enrollment", action, **fields)

    async def change(action, **fields):
        fields["revision"] = shown()["revision"]
        await denied(writer, "enrollment", action, **fields)
        view = await call(action, **fields)
        view.pop("now")
        assert view == shown(), action
        return view

    def local(days):
        return (datetime.now(timezone.utc) + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M")

    def window(view, title):
        # An earlier run on the same stand leaves a cancelled window with this title.
        rows = [row for row in view["windows"] if row["title"] == title]
        return next(row for row in rows if row["status"] != "cancelled")

    first = await call("state")
    zone, mode, invitation = (first[key] for key in ("timeZone", "mode", "invitation"))
    await change("setTimeZone", timeZone="UTC")
    await change("setInvitation", text="Скоро откроем студию.")
    await change("close", mode="waitlist")
    await change("open", title="Короткое", endsAt=local(1))
    planned = await change("schedule", title="Свет", startsAt=local(3), endsAt=local(5))
    key = window(planned, "Свет")["id"]
    moved = await change("change", window=key, endsAt=local(6))
    assert window(moved, "Свет")["endsAt"] != window(planned, "Свет")["endsAt"]

    opening = {"from": "start", "minutes": 0}
    letter = dict(key="open", enabled=True, when=opening, text="Открыто до {end}.", button=None)
    await request(
        writer, "enrollment", "saveMessages", window=key, expectedRevision=0, messages=[letter]
    )
    chosen = dict(window=key, expectedRevision=1)
    account_id = (await request(editor, "author_context"))["accountId"]
    link = dict(id=account_id, chat=str(uuid4().int % 10**9 + 10**9))
    sql(
        "INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES(:'id',:'chat','controlled')",
        **link,
    )
    try:
        trial = dict(chosen, operationId=uid())
        await denied(writer, "enrollment", "testMessages", **trial)
        assert len((await call("testMessages", **trial))["messages"]) == 1
    finally:
        sql(
            "DELETE FROM identity.telegram_link WHERE account_id=:'id' AND telegram_id=:'chat'",
            **link,
        )
    await denied(writer, "enrollment", "reviewMessages", **chosen)
    proof = dict(chosen, token=(await call("reviewMessages", **chosen))["token"], confirmed=True)
    await denied(writer, "enrollment", "confirmMessages", **proof)
    await call("confirmMessages", **proof)
    assert window(shown(), "Свет")["messages"]["state"] == "approved"
    await denied(writer, "enrollment", "cancelMessages", **chosen)
    await call("cancelMessages", **chosen)
    assert window(shown(), "Свет")["messages"]["state"] == "draft"
    await change("cancel", window=key)

    assert await call("statistics") == cabinet(
        "commerce/club-windows", dict(action="statistics")
    )
    assert "start=w_parity" in (await call("link", source="parity"))["url"]
    people = report(owner, "waitlist")
    await denied(writer, "enrollment", "people")
    assert await call("people") == people == await request(editor, "analytics", "waitlist")
    # The checks after this one sell the club as they found it.
    await change("disableWindows", mode=mode)
    await change("setInvitation", text=invitation)
    await change("setTimeZone", timeZone=zone)


async def sales(writer, editor, cabinet, srv, course):
    async def call(action, **fields):
        return await request(editor, "sales", action, **fields)

    for action, route in [("clubSales", "club-sales"), ("enrollment", "club-enrollment")]:
        assert await call(action) == cabinet("commerce/" + route)
    plan = await call("clubSales")
    changed = {**plan, "year": not plan["year"]}
    await denied(writer, "sales", "setClubSales", plan=changed)
    # A completed mutation whose response disappeared must be read back and never retried silently.
    srv.mode = "lost"
    before = srv.calls
    reply = await editor.call_tool(
        "sales", {"command": {"action": "setClubSales", "plan": changed}}
    )
    assert reply.isError and srv.calls == before + 1
    srv.mode = "normal"
    assert await call("clubSales") == {**changed, "revision": changed["revision"] + 1}
    stale = cabinet("commerce/club-sales", changed, 409)
    await call("setClubSales", plan=changed, error=stale["error"])
    updated = await call("clubSales")
    assert updated == cabinet("commerce/club-sales")
    restored = await call("setClubSales", plan={**plan, "revision": updated["revision"]})
    assert restored == {**plan, "revision": updated["revision"] + 1}
    assert restored == await call("clubSales") == cabinet("commerce/club-sales")
    plan = await call("enrollment")
    edit = dict(mode="waitlist", window=None, revision=plan["revision"])
    assert await call("setEnrollment", plan=edit) == cabinet("commerce/club-enrollment")
    assert cabinet("commerce/club-enrollment", edit, 409) == await call(
        "setEnrollment", plan=edit, error="request_rejected"
    )
    offer = (
        await call(
            "publishOffer",
            offer=dict(
                title="Свет",
                amount=12400,
                parts=[dict(id=course, kind="course", title="Свет", days=None)],
            ),
        )
    )["id"]
    terms = json.loads(Path("tools/scenarios/purchase-terms.json").read_text())
    terms["terms"].update(baseAmount=12400, materialsAmount=12400)
    await call("setTerms", offer=offer, **terms)

    async def availability(selling, members):
        courses = cabinet("commerce/course-sales")
        assert (await call("courseSales"))["courses"] == courses
        (setting,) = [row for row in courses if row["course"] == course]
        (variant,) = [row for row in setting["offers"] if row["id"] == offer]
        assert setting["selling"] is selling and variant["members"] is members

    await availability(True, False)
    for selling, members in [(False, True), (True, False)]:
        assert await call("setCourseSales", course=course, selling=selling) == {"ok": True}
        await availability(selling, not members)
        assert await call("setMemberSales", offer=offer, members=members) == {"ok": True}
        await availability(selling, members)
    tariff = dict(id=uid(), months=1, recurring=False, amount=53000, notify=False)
    assert await call("tariff", tariff=tariff) == dict(id=tariff["id"])
    replacement = await call("publishOffer", offer=dict(
        title="Мастерская", amount=55000,
        parts=[dict(kind="club", id="00000000-0000-4000-8000-000000000040",
                    title="Клуб", days=None, months=1, recurring=False)],
    ))
    assert await call("tariff", tariff=tariff) == dict(id=tariff["id"])
    cabinet("commerce/offers/" + tariff["id"], None, 404)
    assert cabinet("commerce/offers/" + replacement["id"])["offers"][0]["amount"] == 55000
    tariff = dict(tariff, id=uid())
    assert await call("tariff", tariff=tariff) == dict(id=tariff["id"])
    cabinet("commerce/offers/" + replacement["id"], None, 404)
    # A new term starts at the read time for a buyer without a current membership.
    route = "commerce/offers?enrollment=1&plans=2"
    earlier = cabinet(route)
    catalog = await call("offers")
    later = cabinet(route)
    for left, actual, right in zip(
        earlier["offers"], catalog["offers"], later["offers"], strict=True
    ):
        if "clubExpiry" in actual:
            assert left.pop("clubExpiry") <= actual.pop("clubExpiry") <= right.pop("clubExpiry")
    assert earlier == catalog == later
    assert (await call("payments"))["payments"] == cabinet("commerce/payments")
    starts = datetime.now(timezone.utc) + timedelta(days=10)

    def instant(value):
        return value.isoformat(timespec="seconds").replace("+00:00", "Z")

    event = dict(
        slug="light_" + uuid4().hex[:8],
        title="Практикум",
        startsAt=instant(starts),
        endsAt=instant(starts + timedelta(hours=1)),
        offerId=tariff["id"],
        liveUrl="https://example.test/talk",
    )
    await denied(writer, "workshop", "schedule", **event)
    await request(editor, "workshop", "schedule", **event)

    async def current():
        actual = await request(editor, "workshop", "list")
        assert actual == cabinet("workshop", dict(action="list"))
        return next(row for row in actual["items"] if row["slug"] == event["slug"])

    slug = event["slug"]
    first = await current()
    move = dict(
        slug=slug,
        version=first["version"],
        startsAt=instant(starts + timedelta(days=1)),
        endsAt=instant(starts + timedelta(days=1, hours=1)),
    )
    await denied(writer, "workshop", "reschedule", **move)
    await request(editor, "workshop", "reschedule", **move)
    stale = cabinet("workshop", dict(action="reschedule", **move), 409)
    await request(editor, "workshop", "reschedule", **move, error=stale["error"])
    moved = await current()
    assert moved["version"] == first["version"] + 1
    assert moved["startsAt"].replace(".000Z", "Z") == move["startsAt"]
    record = dict(slug=slug, version=moved["version"], replayUrl="https://example.test/recording")
    await request(editor, "workshop", "record", **record, error="workshop_unavailable")
    sql(
        """UPDATE funnels.workshop SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE slug=:'s'""",
        s=slug,
    )
    await denied(writer, "workshop", "record", **record)
    await request(editor, "workshop", "record", **record)
    assert (await current())["recorded"]
    assert (
        cabinet("workshop", dict(action="record", **record), 409)["error"] == "workshop_unavailable"
    )


async def crm(editor, owner, source):
    async def same(action, **fields):
        # An hour of the growth chart may begin between two reads.
        before = report(owner, action, **fields)
        actual = await request(editor, "analytics", action, **fields)
        assert actual in (before, report(owner, action, **fields)), ("analytics", action)
        return actual

    for action in ("overview", "bot", "learning", "club", "sales"):
        await same(action)
    assert (await same("source", source=source))["funnel"]["source"] == source
    person = (await same("people", audience="site"))["rows"][0]["id"]
    assert (await same("person", id=person))["person"]["id"] == person


async def reports(editor, cabinet, source):
    assert await request(editor, "analytics", "recordViews", source=source, views=7) == dict(
        source=source, views=7
    )
    assert await request(editor, "analytics", "events", limit=4) == cabinet("events?limit=4")
    assert await request(editor, "analytics", "report") == cabinet("events/report")
    contact = uid()
    assert await request(editor, "analytics", "contact", contact=contact) == cabinet(
        "events/contact?contact=" + contact
    )
    assert await request(editor, "checks", "diagnostics") == cabinet("diagnostics")
    draft = dict(
        issue=29,
        revision=revision,
        command=uid(),
        channel="automatic",
        result="passed",
        provider="controlled",
        expected="Два клиента",
        actual="Оба прочитали один кабинет",
        problems="Проверка изолирована",
        next="Отозвать ключ",
        reference="author-remote.json",
    )
    await request(editor, "checks", "record", report=draft)
    stored = [row for row in cabinet("author/checks") if row.get("command") == draft["command"]]
    assert len(stored) == 1 and {key: stored[0][key] for key in draft} == draft
    assert cabinet("author/checks", draft) == {"ok": True}
    reports = (await request(editor, "checks", "reports"))["reports"]
    assert reports == cabinet("author/checks")
    assert [row for row in reports if row.get("command") == draft["command"]] == stored
    assert (
        await editor.call_tool(
            "checks",
            {
                "command": {
                    "action": "record",
                    "report": {**draft, "channel": "owner", "command": uid()},
                }
            },
        )
    ).isError
    assert (
        sql("SELECT count(*) FROM delegation_history WHERE tool='settings' AND action='register'")
        != "0"
    )
