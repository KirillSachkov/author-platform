"""Exercise remaining owner operations on the synthetic acceptance installation."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4
import json

from author_parity import comparison, denied, request, uid
from cabinet_fixture import account, expect, output, publish_test_offer, sql, support_message, web
from identity_fixture import begin, bot, decide, start, user
from support_bank_fixture import checkout, notify, order_row, process_purchases, wait


def instant(hours):
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


async def course_release(writer, editor, same):
    course = (await request(writer, "programme", "create", title="Проверка акустики"))["id"]
    lesson = await request(
        writer,
        "programme",
        "addLesson",
        courseId=course,
        version=1,
        title="Две дорожки",
        text="Исходная запись",
        publish=False,
    )
    material = lesson["materialId"]

    async def read():
        return await same("material_draft", "materials", "read", materialId=material)

    await request(
        writer,
        "material_draft",
        "append",
        materialId=material,
        body=dict(kind="text", style="paragraph", text="Контрольный фрагмент"),
    )
    first, second = (await read())["draft"]["blocks"]
    await request(
        writer,
        "material_draft",
        "move",
        materialId=material,
        blockId=second["id"],
        beforeBlockId=first["id"],
    )
    state = await read()
    assert [b["id"] for b in state["draft"]["blocks"]] == [second["id"], first["id"]]
    title = "Сравнение двух дублей"
    await request(
        writer,
        "material_draft",
        "rename",
        materialId=material,
        version=state["publication"]["version"],
        title=title,
    )
    hit = await same("material_draft", "materials", "search", query="контрольный фрагмент")
    match = next(x for x in hit["matches"] if x["id"] == material)
    assert match["title"] == title and match["fragments"][0]["blockId"] == second["id"]
    edition = (await read())["publication"]
    await request(
        editor,
        "programme",
        "publishLessons",
        lessons=[dict(materialId=material, version=edition["version"])],
    )
    current = (await same("programme", "courses", "read", courseId=course))["course"]
    covered = await request(
        writer, "programme", "cover", courseId=course, version=current["version"], cover="sound"
    )
    assert covered["cover"] == "sound"
    await request(
        editor, "programme", "publishProgramme", courseId=course, version=covered["version"]
    )
    active = (await same("programme", "courses", "read", courseId=course))["course"]
    assert active["cover"] == "sound" and active["published"] and not active["coverChanged"]
    return course, material


async def guides(writer, editor, same, material):
    target = dict(kind="material", id=material)
    path = "courses/club/guides"

    async def selection():
        view = await same("club", path, "list")
        return next(x for x in view["selections"] if x["id"] == material)

    await denied(writer, "club", "include", items=[target])
    await request(editor, "club", "include", items=[target])
    await request(editor, "club", "categorize", ids=[material], category="Звук")
    assert await selection() == {**target, "archived": False, "category": "Звук"}
    created = await request(writer, "club", "create", kind="collection", title="Начало записи")
    group = dict(id=created["id"])
    content = dict(title="Дубли", sections=[dict(title="Подготовка", steps=[target])])
    saved = await request(
        writer, "club", "save", version=created["version"], draft=content, **group
    )
    assert saved["draft"] == content and not saved["published"]
    await denied(writer, "club", "publish", version=saved["version"], **group)
    result = await request(editor, "club", "publish", version=saved["version"], **group)
    items = (await same("club", path, "list"))["guides"]
    assert next(g for g in items if g["id"] == group["id"]) == result
    assert result["published"] == content
    await request(editor, "club", "archive", items=[target])
    assert (await selection())["archived"]


async def sessions(editor, same, course, cabinet):
    event = uid()
    appointment = dict(title="Монтаж", link="https://example.test/lesson", at=instant(5))
    audience = dict(courseId=course)

    async def live(action, **fields):
        await request(editor, "programme", "live", command=dict(action=action, id=event, **fields))
        view = await same("programme", "courses", "live", command=dict(action="list"))
        return next(x for x in view["items"] if x["id"] == event)

    session = await live("schedule", audience=audience, **appointment)
    announced = await live("announce", version=session["version"], notify=False)
    assert announced["announced"] and not announced["started"]
    appointment.update(at=instant(7), title="Сведение")
    changed = await live("reschedule", version=announced["version"], **appointment)
    assert changed["version"] == announced["version"] + 1 and changed["title"] == "Сведение"

    assert datetime.fromisoformat(changed["at"]) == datetime.fromisoformat(appointment["at"])

    # The news entry is visible to students only. Its approval is bound to this exact operation.
    news = dict(
        title="Две дорожки",
        text="Материал для проверки",
        audience=audience,
        notify=True,
        publish=True,
        operationId=uid(),
    )
    plan = await request(editor, "programme", "reviewAnnouncement", **news)
    assert plan["approval"]["audience"] == 0
    fields = dict(confirmed=True, approval=plan["approval"], **news)
    confirmed = await request(editor, "programme", "announce", **fields)
    assert confirmed == cabinet("courses", dict(action="announce", **fields))
    # A published entry starts pinned. Home of the course keeps it until the author unpins it.
    for pinned in (False, True):
        pin = dict(id=news["operationId"], pinned=pinned)
        assert await request(editor, "programme", "pinAnnouncement", **pin) == cabinet(
            "courses", dict(action="pinAnnouncement", **pin)
        )
        entries = (await request(editor, "settings", "announcements"))["items"]
        assert next(n for n in entries if n["id"] == pin["id"])["pinned"] is pinned
    return news["operationId"]


def owner_delivery():
    # Earlier editorial checks may leave unrelated controlled queue items.
    for _ in range(50):
        sent = json.loads(
            output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "tick")
        )
        if sent and sent.get("chat") == str(user):
            return sent
        if not sent or sent.get("kind") == "idle":
            break
    raise AssertionError("Проба не доставлена тестовому автору")


async def trials(owner, writer, editor, same):
    link, ticket = begin("link", owner)
    start(user, ticket)
    decide(user, link)
    expect(200, "auth/telegram/complete", link, owner)
    slug = "sample_" + uuid4().hex[:12]
    draft = dict(
        title="Проверка записи",
        first="end",
        material=dict(title="Пример", content="Файл"),
        steps=[dict(id="end", text="Запись готова", delaySeconds=0)],
    )
    await request(writer, "funnel", "save", slug=slug, expectedRevision=0, draft=draft)
    version = dict(slug=slug, expectedRevision=1)
    history = await same("funnel", "funnels", "history", slug=slug)
    assert history["revisions"] == [dict(revision=1, title=draft["title"])]
    operation = uid()
    await request(editor, "funnel", "test", **version, operationId=operation)
    assert owner_delivery()["method"] == "sendDocument"
    assert owner_delivery()["method"] == "sendMessage"
    state = await same("funnel", "funnels", "status", operationId=operation)
    assert state["deliveries"] == {"delivered": 2}
    released = await request(editor, "funnel", "publish", **version)
    vid = released["versionId"]
    await request(editor, "funnel", "stop", versionId=vid)
    versions = (await same("funnel", "funnels", "list"))["versions"]
    assert next(row for row in versions if row["versionId"] == vid)["stopped"]

    post = uid()
    content = dict(
        title="Только проба",
        target={"kind": "channel"},
        sendAt=None,
        body=dict(text="Синтетическое сообщение"),
    )
    await request(writer, "funnel", "compose", id=post, expectedRevision=0, draft=content)
    messages = (await same("funnel", "funnels", "messages"))["messages"]
    assert next(row for row in messages if row["id"] == post)["revision"] == 1
    trial = dict(id=post, expectedRevision=1, operationId=uid(), target="owner")
    once = await request(editor, "funnel", "trial", **trial)
    assert once == await request(editor, "funnel", "trial", **trial)
    assert owner_delivery()["method"] == "sendMessage"
    state = await same("funnel", "funnels", "status", operationId=trial["operationId"])
    assert state["deliveries"] == {"delivered": 1}


async def assistance(owner, writer, editor, same, course, material, news):
    address, buyer = account()
    buyer_id = expect(200, "account", session=buyer)[1]["accountId"]
    _, guest = account()
    guest_id = expect(200, "account", session=guest)[1]["accountId"]
    lesson = f"courses/{course}/lessons/{material}"
    announcement = "courses/announcements/" + news
    expect(403, lesson, session=buyer)
    expect(404, announcement, session=buyer)
    payment = checkout(owner, buyer, course, 43100, communities=["00000000-0000-4000-8000-000000000039"])
    assert notify(payment) == (200, "OK")
    order = payment["order"]

    def issued():
        process_purchases()
        return order_row(buyer, order)["issued"]

    wait(issued)
    expect(200, lesson, session=buyer)
    expect(200, announcement, session=buyer)
    expect(403, "support", dict(action="student", accountId=buyer_id), buyer)

    def paid_rights():
        return sql(
            """SELECT count(*) FROM access_purchase_rights
               WHERE purchase_id=:'id' AND account_id=:'buyer' AND revoked_at IS NULL""",
            id=order,
            buyer=buyer_id,
        )

    assert paid_rights() == "2"
    assert (
        sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'id'", id=payment["attempt"])
        == "1"
    )
    detail = await same("support", "support", "student", accountId=buyer_id)
    assert any(not item["manual"] for item in detail["bases"])
    remind = dict(id=order, idempotencyKey=uid())
    await denied(writer, "support", "remind", **remind)
    assert await request(editor, "support", "remind", **remind) == {"state": "delivered"}
    assert web + "/account?connect=telegram#connect-telegram" in support_message(address, "Подключи Telegram в кабинете")
    token = dict(
        id=order,
        email="help-" + uuid4().hex + "@example.test",
        independentlyVerified=True,
        idempotencyKey=uid(),
    )
    recovery = await request(editor, "support", "recover", **token)
    assert recovery["state"] == "pending"
    assert recovery == await request(editor, "support", "recover", **token)
    assert recovery["id"] == sql(
        """SELECT id FROM identity.account_recovery
           WHERE idempotency_key=:'key' AND account_id=:'buyer' AND old_email=:'old'
             AND new_email=:'new' AND state='pending' AND delivered_at IS NOT NULL""",
        key=token["idempotencyKey"], buyer=buyer_id, old=address, new=token["email"],
    )
    assert support_message(token["email"], "Подтверждение восстановления кабинета")
    assert expect(200, "account", session=buyer)[1]["email"] == address

    offer = publish_test_offer(
        dict(
            title="Курс в подарок",
            amount=15000,
            parts=[dict(kind="course", title="Звук", id=course, days=30)],
        ),
        owner,
    )["id"]
    grant = dict(accountId=guest_id, offer=offer, idempotencyKey=uid())
    await denied(writer, "support", "grant", **grant)
    await request(editor, "support", "grant", **grant, error="preview_required")
    assert (
        expect(409, "support", dict(action="grant", **grant), owner)[1]["error"]
        == "preview_required"
    )
    expect(403, lesson, session=guest)

    target = dict(
        offer=offer,
        recipients=dict(list=[address]),
        reason="Дополнительный доступ",
        startsAt=instant(-1),
        days=30,
    )
    preview = await same("support", "support", "previewGrant", **target)
    assert not preview["conflicts"] and [row["accountId"] for row in preview["rows"]] == [buyer_id]
    batch = dict(**target, token=preview["token"], idempotencyKey=uid())
    await denied(writer, "support", "applyGrant", **batch)
    delivery = await request(editor, "support", "applyGrant", **batch)
    assert delivery == await request(editor, "support", "applyGrant", **batch)
    (manual,) = delivery["issued"]
    assert manual["accountId"] == buyer_id

    def check_manual_right(*, revoked):
        # The paid course still opens without this grant. Require exactly one
        # matching row for this basis, including its original start and term.
        assert (
            sql(
                """SELECT account_id=:'buyer' AND kind='course' AND target_id=:'course'
                      AND starts_at=:'start'::timestamptz AND starts_at<=access_term_now()
                      AND expires_at=starts_at+interval '720 hours' AND expires_at>access_term_now()
                      AND (revoked_at IS NOT NULL)=:'revoked'::boolean
               FROM access_purchase_rights WHERE purchase_id=:'basis'""",
                buyer=buyer_id,
                course=course,
                start=target["startsAt"],
                basis=manual["basis"],
                revoked=revoked,
            )
            == "t"
        )

    check_manual_right(revoked=False)
    # The legacy single grant can replay an existing receipt only. Its key is distinct
    # from the batch key and must never create a second manual basis.
    key = sql("SELECT request_key FROM commerce_manual_bases WHERE id=:'id'", id=manual["basis"])
    replay = dict(accountId=buyer_id, offer=offer, idempotencyKey=key)
    assert await same("support", "support", "grant", **replay) == dict(basis=manual["basis"])
    assert (
        sql("SELECT count(*) FROM commerce_manual_bases WHERE account_id=:'id'", id=buyer_id) == "1"
    )
    await request(editor, "support", "revoke", accountId=buyer_id, basis=manual["basis"])
    check_manual_right(revoked=True)
    expect(200, lesson, session=buyer)
    assert paid_rights() == "2"
    # An abandoned foreign-card attempt on the same order. No provider request.
    attempt = uid()
    sql(
        """INSERT INTO commerce_attempts(id,order_id,connection,method,status,terminal,payment_url)
           VALUES (:'id',:'sale','prodamus','foreign-card','pending','synthetic.payform.ru',
                   'https://example.test/closed')""",
        id=attempt, sale=order,
    )
    review = dict(attempt=attempt, amount=43100, outcome="closed", verified=True)
    await denied(writer, "support", "verifyProdamus", **review)
    assert await same("support", "support", "verifyProdamus", **review) == {"verified": True}
    assert sql("SELECT status FROM commerce_attempts WHERE id=:'id'", id=attempt) == "failed"
    assert paid_rights() == "2"
    refund = dict(connection=payment["connection"], external_id=payment["reference"])
    await denied(writer, "support", "refund", **refund)
    assert await request(editor, "support", "refund", **refund) == {"status": "confirmed"}
    assert (await same("support", "support", "read", id=order))["order"]["refunded"]
    assert paid_rights() == "0"
    expect(403, lesson, session=buyer)
    expect(404, announcement, session=buyer)


async def private_sale(writer, editor, cabinet, course):
    """A purchase for whoever is given its address, made and closed by an agent."""
    path = "commerce/personal-links"
    link = dict(
        id=uid(),
        product=dict(
            kind="courses",
            parts=[dict(kind="course", id=course, title="Звук", days=None)],
            terms=dict(
                url="https://example.test/terms",
                label="Условия покупки",
                summary="Доступ навсегда",
                text="Условия для проверки",
                baseAmount=25000,
                materialsAmount=25000,
                supportAmount=0,
            ),
        ),
        amount=25000,
        limit=1,
    )
    await denied(writer, "sales", "createPersonalLink", link=link)
    created = await request(editor, "sales", "createPersonalLink", link=link)
    assert created == cabinet(path, link) and created["state"] == "open"
    assert await request(editor, "sales", "personalLinks") == cabinet(path)
    await denied(writer, "sales", "disablePersonalLink", link=created["id"])
    await request(editor, "sales", "disablePersonalLink", link=created["id"])
    shown = next(row for row in cabinet(path)["links"] if row["id"] == created["id"])
    assert shown["state"] == "disabled" and expect(200, "commerce/offers/" + created["id"])[1]["offers"] == []


async def release_operations(owner, writer, editor):
    cabinet, same = comparison(editor, owner)
    course, material = await course_release(writer, editor, same)
    await guides(writer, editor, same, material)
    news = await sessions(editor, same, course, cabinet)
    await trials(owner, writer, editor, same)
    await private_sale(writer, editor, cabinet, course)
    await assistance(owner, writer, editor, same, course, material, news)
