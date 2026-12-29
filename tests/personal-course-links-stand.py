"""Sell courses by personal links against the owned PostgreSQL stand and the synthetic bank.

What a link of any kind does with its places, notes and permissions is in personal-links-stand.py.
Here are the terms, the course sales, the club members and the owners of a course."""

import asyncio
import json
from urllib.error import HTTPError
from uuid import uuid4

from author_parity import request
from author_tls import connect, installation_server
from cabinet_fixture import account, api, publish_sample_course, publish_test_offer, sql, web
from club_terms_fixture import agree, edition
from contact_fixture import move
from controlled_evidence import report_passed
from personal_links_fixture import (
    at_once, author, authorship, before_bank, call, changed, disable, expire, group, in_server,
    offered, order, page, path, register, sent, view,
)
from support_bank_fixture import attempt, notify, process_purchases

price = 23817
checks = []


def course(id, title="Ритм", **fields):
    return dict(kind="course", id=id, title=title, **fields)


def terms(**change):
    return dict(
        url="https://example.test/legal/personal/v1",
        text="Синтетическая редакция личной ссылки.",
        label="Принимаю тестовую оферту личной ссылки",
        summary="Доступ после оплаты.",
        baseAmount=price,
        materialsAmount=price - 817,
        supportAmount=817,
    ) | change


def command(parts, conditions=None, title=None, **fields):
    product = dict(kind="courses", parts=parts)
    if conditions is not False:
        product["terms"] = conditions or terms()
    if title:
        product["title"] = title
    return dict(id=str(uuid4()), product=product, amount=price) | fields


def create(parts, conditions=None, **fields):
    return call(200, path, command(parts, conditions, **fields), author)


def refused(reason, body, code=422):
    assert call(code, path, body, author) == {"error": reason}, reason


def untouched(link):
    shown = view(link)
    assert (shown["state"], shown["purchases"], shown["buyers"]) == ("open", 0, [])


def row(buyer, key):
    return next(o for o in call(200, "commerce/orders?plans=2", session=buyer) if o["id"] == key)


def payment_body(buyer, key, connection="test", **fields):
    token = row(buyer, key)["purchaseQuote"]["token"]
    return dict(order=key, connection=connection, purchaseAcceptance=token, **fields)


def settle(buyer, key, url, amount=price):
    form, reference = url.split("/")[-2:]
    assert notify(dict(attempt=form, reference=reference, amount=amount, connection="test")) == (200, "OK")
    process_purchases()
    assert call(200, f"commerce/orders/{key}/status", session=buyer)["state"] == "issued"


def buy(buyer, link):
    key = order(buyer, link["id"])
    url = call(200, "commerce/attempts", payment_body(buyer, key), buyer)["url"]
    settle(buyer, key, url, link["amount"])
    return key


def rights(key):
    """What the purchase opened: the target and how many days it lasts."""
    return json.loads(
        sql(
            """SELECT coalesce(jsonb_object_agg(target_id,round(extract(epoch FROM expires_at-p.paid_at)/86400)),'{}')
               FROM access_purchase_rights r JOIN commerce_purchases p ON p.order_id::text=r.purchase_id::text
               WHERE p.order_id=:'id' AND r.revoked_at IS NULL""",
            id=key,
        )
    )


def selling(target, value):
    call(200, "commerce/course-sales", dict(course=target, selling=value), author)


def creation(first, second, plain):
    """Every shape of the product, both sources of the terms and every reason not to create."""
    whole = [course(first), dict(kind="community", id=group, title="Практикум", days=30)]
    body = command(whole, note="Для знакомого")
    link = call(200, path, body, author)
    stored = [course(first, days=None), dict(kind="community", id=group, title="Практикум", days=30)]
    shown = {key: value for key, value in terms().items() if key != "text"}
    assert link["product"] == dict(kind="courses", parts=stored, terms=shown)
    assert (link["title"], link["amount"], link["limit"], link["state"]) == ("Ритм", price, 1, "open")
    assert call(200, path, body, author) == link
    refused("request_changed", body | dict(product=command(whole, terms(label="Другое"))["product"]), 409)

    pair = [course(first, days=60), course(second, "Тон", days=None)]
    assert create(pair)["title"] == "Ритм, Тон" and create(pair, title="Набор")["title"] == "Набор"
    long = [course(first, "Я" * 150, days=None), course(second, "Ю" * 150, days=None)]
    assert create(long)["title"] == "Курсы: 2"

    # The text comes from an ordinary offer, the amounts from the author. A later edition changes nothing.
    amounts = dict(baseAmount=40000, materialsAmount=price, supportAmount=0)
    source = dict(offer=plain, **amounts)
    body = command([course(first)], source)
    link = call(200, path, body, author)
    quote = offered(link["id"])["offers"][0]["purchaseQuote"]
    text = "Синтетическая редакция 1 для проверки оформления заказа."
    assert (quote["edition"], quote["text"], quote["baseAmount"]) == (1, text, 40000)
    later = terms(text="Редакция 2", baseAmount=15000, materialsAmount=15000, supportAmount=0)
    call(200, f"commerce/offers/{plain}/purchase-terms", dict(edition=2, terms=later), author)
    assert offered(link["id"])["offers"][0]["purchaseQuote"] == quote
    assert call(200, path, body, author)["id"] == link["id"]
    fresh = create([course(first)], source)
    assert offered(fresh["id"])["offers"][0]["purchaseQuote"]["text"] == "Редакция 2"

    bare = call(200, "commerce/offers", dict(title="Без условий", amount=100, parts=[course(first)]), author)["id"]
    missing = "purchase_terms_missing"
    refused(missing, command([course(first)], False))
    for offer in (bare, str(uuid4()), link["id"]):
        refused(missing, command([course(first)], dict(offer=offer, **amounts)))
    mismatch = "purchase_terms_mismatch"
    refused(mismatch, command([course(first)], terms(supportAmount=0)))
    refused(mismatch, command([course(first)], terms(baseAmount=price - 1)))
    refused(mismatch, command([course(first)], source, amount=price + 1))
    draft = call(200, "courses", dict(action="create", title="Черновик"), author)["id"]
    for absent in (draft, str(uuid4())):
        refused("course_unavailable", command([course(first, days=None), course(absent, "Тон", days=None)]))
    refused("group_unavailable", command([course(first), dict(kind="community", id=str(uuid4()), title="Нет")]))
    unpaid = in_server(author, "personal-links", command([course(first)]), BANK_DISABLED_METHODS="tbank,test,prodamus")
    assert unpaid == [422, {"error": "payment_method_missing"}]
    for wrong in (
        [],
        [whole[1]],
        [course(first), course(first.upper())],
        [course(first), course(second)],
        [course(first, days=0)],
    ):
        refused("request_rejected", command(wrong), 400)
    _, student = account()
    call(403, path, command([course(first)]), student)
    checks.append(
        "Курс, курс с группой и два курса, условия целиком и из предложения. "
        "Новая редакция предложения ссылку не изменила. Каждый отказ назвал причину."
    )


def sources(first, plain):
    """What the author chooses from in the cabinet. Nobody else reads it."""
    route = path + "/sources"
    _, student = account()
    call(401, route)
    call(403, route, session=student)
    call(405, route, {}, author)
    bare = call(200, "commerce/offers", dict(title="Без редакции", amount=100, parts=[course(first)]), author)["id"]
    selling(first, False)
    found = call(200, route, session=author)
    assert dict(id=group, title="Практикум") in found["groups"]
    assert "-1003" not in json.dumps(found), "The address of a chat stays inside"
    offers = {o["id"]: o for o in found["offers"]}
    assert bare not in offers and not {link["id"] for link in call(200, path, session=author)["links"]} & set(offers)
    latest = {key: value for key, value in terms(baseAmount=15000, materialsAmount=15000, supportAmount=0).items() if key != "text"}
    assert offers[plain] == dict(
        id=plain, title="Обычный курс", amount=15000, parts=[course(first, days=None)], terms=latest
    )
    selling(first, True)
    checks.append("Автор читает группы и предложения с условиями, и с остановленной продажей. Остальным список закрыт.")


async def agent(srv, first, plain):
    register(srv, seller=["read", "sales"])
    async with connect(srv, "seller") as seller:
        # The longest text the contract allows, in the longest JSON form.
        body = command([course(first)], terms(text="Я" * 100000))
        link = await request(seller, "sales", "createPersonalLink", link=body)
        assert link == view(link) and link["product"]["parts"] == [course(first, days=None)]
        named = command([course(first)], dict(offer=plain, baseAmount=price, materialsAmount=price, supportAmount=0))
        assert (await request(seller, "sales", "createPersonalLink", link=named))["state"] == "open"
        address = dict(email="agent@example.test")
        bound = command([course(first)], recipient=address)
        link = await request(seller, "sales", "createPersonalLink", link=bound)
        assert link["recipient"] == address and link["product"]["kind"] == "courses"
        assert await request(seller, "sales", "createPersonalLink", link=bound) == link
        short = command([course(first)], False)
        await request(seller, "sales", "createPersonalLink", link=short, error="purchase_terms_missing")
        wrong = command([course(first)], terms(supportAmount=1))
        await request(seller, "sales", "createPersonalLink", link=wrong, error="purchase_terms_mismatch")
        # The settings of ordinary offers do not reach a link.
        rejected = dict(error="request_rejected")
        await request(seller, "sales", "setMemberSales", offer=link["id"], members=False, **rejected)
        await request(seller, "sales", "setTerms", offer=link["id"], edition=2, terms=terms(), **rejected)
    checks.append("Агент создал ссылку с полными условиями и по предложению и получил причины отказа.")


def stopped_sales(first, second, plain):
    """The author has stopped both courses. Only the links sell."""
    for target in (first, second):
        selling(target, False)
    products = (
        ([course(first)], {first: None}),
        ([course(first, days=45), dict(kind="community", id=group, title="Практикум")], {first: 45, group: 45}),
        ([course(first, days=None), course(second, "Тон", days=90)], {first: None, second: 90}),
    )
    made = []
    for parts, opened in products:
        link = create(parts, limit=None)
        made.append(link["id"])
        _, buyer = account()
        call(404, f"commerce/offers/{plain}", session=buyer)
        order(buyer, plain, 404)
        html = page("/offers/" + link["id"], buyer)[1]
        assert "238,17" in html and f'data-offer="{link["id"]}"' in html and terms()["label"] in html
        key = order(buyer, link["id"])
        quote = row(buyer, key)["purchaseQuote"]
        call(409, "commerce/attempts", dict(order=key, connection="test"), buyer)
        assert sent(key) == 0, "No payment without the accepted terms"
        settle(buyer, key, call(200, "commerce/attempts", payment_body(buyer, key), buyer)["url"])
        assert rights(key) == opened
        bought = row(buyer, key)
        (accepted,) = bought["acceptedTerms"]
        assert accepted.pop("acceptedAt") and accepted == quote and quote["edition"] == 1
        assert quote["text"] == terms()["text"] and bought["issued"] and bought["payments"] == 1
        html = page("/orders/" + key, buyer)[1]
        assert "Принятие оферты · редакция 1" in html and terms()["text"] in html
        call(200, f"courses/{first}", session=buyer)
        shown = view(link)
        assert (shown["state"], shown["purchases"], shown["buyers"][0]["order"]) == ("open", 1, key)

    _, visitor = account()
    settings = call(200, "commerce/course-sales", session=author)
    assert plain in json.dumps(settings)
    assert not any(c["selling"] for c in settings if c["course"] in (first, second))
    grants = page("/author/support/" + key, author)[1]
    assert plain in grants, "The list for a manual grant"
    seen = [json.dumps(settings), grants, page("/author/payments?courses=1", author)[1], page("/offers", visitor)[1]]
    seen += [json.dumps(call(200, "commerce/offers?plans=2", session=who)) for who in (None, visitor, author)]
    assert not any(link in text for link in made for text in seen)
    call(409, "commerce/course-sales", dict(offer=made[0], members=True), author)
    call(409, f"commerce/offers/{made[0]}/purchase-terms", dict(edition=2, terms=terms()), author)
    for target in (first, second):
        selling(target, True)
    checks.append(
        "Покупка трёх составов при остановленных курсах, сроки доступа верны, принятые условия в заказе. "
        "Остальным курс закрыт. Ссылок нет в каталоге, настройках и списке выдачи."
    )


def one_place(first):
    """Two buyers of a one-time link pay at the same moment, and the link closes under a buyer."""
    link = create([course(first)])
    people = [account()[1] for _ in range(2)]
    orders = [order(buyer, link["id"]) for buyer in people]
    bodies = [payment_body(buyer, key) for buyer, key in zip(people, orders)]
    pay = lambda at: api("commerce/attempts", bodies[at], people[at])[::2]
    answers = at_once(lambda: pay(0), lambda: pay(1))
    assert sorted(code for code, _ in answers) == [200, 409], answers
    winner = 0 if answers[0][0] == 200 else 1
    loser = 1 - winner
    assert answers[loser][1] == changed and sent(*orders) == 1
    assert offered(link["id"], people[winner])["link"] == dict(state="busy", order=orders[winner])
    assert offered(link["id"], people[loser]) == dict(offers=[], methods=[], link=dict(state="busy"))
    assert "По ссылке уже идёт оплата" in page("/orders/" + orders[loser], people[loser])[1]
    assert order(people[loser], link["id"], 409) == changed
    assert pay(winner) == answers[winner], "The same form"

    form, reference = answers[winner][1]["url"].split("/")[-2:]
    refusal = dict(attempt=form, reference=reference, amount=price, connection="test")
    assert notify(refusal, state="failed") == (200, "OK")
    payment = attempt(people[loser], orders[loser], price, "test")
    assert notify(payment) == (200, "OK")
    process_purchases()
    assert "Ссылка уже использована" in page("/offers/" + link["id"], people[winner])[1]
    assert page("/offers/" + link["id"], people[loser])[0].endswith(f"/courses/{first}?published=1")
    assert call(409, "commerce/attempts", bodies[winner], people[winner]) == changed
    assert view(link)["state"] == "used" and view(link)["purchases"] == 1
    checks.append("Из двух одновременных покупателей до банка дошёл один, отказ освободил место.")

    _, buyer = account()
    link = create([course(first)], expiresAt="2099-01-02T10:00:00Z")
    key = order(buyer, link["id"])
    body = payment_body(buyer, key)
    expire(link)
    assert call(409, "commerce/attempts", body, buyer) == changed == order(buyer, link["id"], 409)
    assert sent(key) == 0
    for route in ("/offers/" + link["id"], "/orders/" + key):
        assert "Срок ссылки закончился" in page(route, buyer)[1]

    # A form opened before the link is disabled is paid and gives the course.
    link = create([course(first)])
    key = order(buyer, link["id"])
    body = payment_body(buyer, key)
    url = call(200, "commerce/attempts", body, buyer)["url"]
    disable(link)
    assert call(409, "commerce/attempts", body, buyer) == changed
    assert "Ждём ответ банка" in page("/orders/" + key, buyer)[1]
    settle(buyer, key, url)
    assert rights(key) == {first: None} and view(link)["state"] == "disabled"

    # The link closes after the attempt is admitted and before the bank hears of it.
    for close in (disable, expire):
        _, late = account()
        link = create([course(first)])
        key = order(late, link["id"])
        body = payment_body(late, key)
        assert before_bank(lambda: call(409, "commerce/attempts", body, late), lambda: close(link))[0] == changed
        assert sent(key) == 0
        assert sql("SELECT status FROM commerce_attempts WHERE order_id=:'id'", id=key) == "failed"
    checks.append("Срок и отключение закрыли оплату до банка. Открытая раньше форма дала курс.")


def join(amount=price):
    """A person with a month in the club, and the order of it."""
    _, member = account()
    plan = dict(id=str(uuid4()), product=dict(kind="club", months=1, recurring=False), amount=amount)
    key = order(member, call(200, path, plan, author)["id"])
    paying = agree(member, dict(order=key, connection="test"))
    settle(member, key, call(200, "commerce/attempts", paying, member)["url"], amount)
    return member, key


def finish(key):
    """The term of an earlier purchase is over."""
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'", id=key)


def members(first, second):
    """The club opens the course to a member. The link sells it to them for good, once."""
    if not call(200, "commerce/club-terms", session=author):
        call(200, "commerce/club-terms", edition(), author)
    call(200, "courses/club", dict(kind="course", id=first, action="include"), author)
    selling(first, False)
    member, _ = join()

    # Access for a while adds nothing to the club, so the member goes to the course.
    limited = create([course(first, days=30)])
    assert page("/offers/" + limited["id"], member)[0].endswith(f"/courses/{first}?published=1")
    link, spare = create([course(first)]), create([course(first)])
    html = page("/offers/" + link["id"], member)[1]
    assert "Купить навсегда · 238,17" in html and "по клубу" in html
    early = order(member, spare["id"])
    key = order(member, link["id"])
    body = payment_body(member, key)
    assert call(409, "commerce/attempts", body, member) == {"existingAccess": True}
    settle(member, key, call(200, "commerce/attempts", body | dict(lifetimePurchase=True), member)["url"])
    assert rights(key) == {first: None} and view(link)["purchases"] == 1

    # Now an owner. Nothing they do takes a place.
    for target in (spare, limited):
        reached, _ = page("/offers/" + target["id"], member)
        assert reached.endswith(f"/courses/{first}?published=1")
        assert order(member, target["id"], 409) == {"existingAccess": True}
    late = payment_body(member, early) | dict(lifetimePurchase=True)
    assert call(409, "commerce/attempts", late, member) == {"existingAccess": True}
    assert "Курс уже твой" in page("/orders/" + early, member)[1] and sent(early) == 0
    for target in (spare, limited):
        untouched(target)
    disable(spare)
    assert offered(spare["id"], member) == dict(
        offers=[], methods=[], link=dict(state="disabled"), openCourse=first
    )
    assert offered(spare["id"]) == dict(offers=[], methods=[], link=dict(state="disabled"))
    # A set with a course they do not have is still sold, and names the one they own.
    pair = create([course(first, days=None), course(second, "Тон", days=None)])
    assert "«Ритм» уже доступен навсегда." in page("/offers/" + pair["id"], member)[1]
    buy(member, pair)
    checks.append("Участник клуба купил курс навсегда. Владелец курса попадает в курс, место не занято.")


def for_good(first, second):
    """Whoever does not own every course of a link for good can buy it for good, however they have them now."""
    both = [course(first, days=None), course(second, "Тон", days=None)]
    chat = dict(kind="community", id=group, title="Практикум", days=30)

    def upgrade(buyer, parts, opened, *words):
        """The page says what the person has now, and the purchase needs their word."""
        link = create(parts)
        location, html = page("/offers/" + link["id"], buyer)
        assert location.endswith(link["id"]) and "Купить навсегда · 238,17" in html
        assert all(word in html for word in words), words
        key = order(buyer, link["id"])
        assert "Купить навсегда · 238,17" in page("/orders/" + key, buyer)[1]
        body = payment_body(buyer, key)
        assert call(409, "commerce/attempts", body, buyer) == {"existingAccess": True}
        form = call(200, "commerce/attempts", body | dict(lifetimePurchase=True), buyer)["url"]
        waiting = page(f"/orders/{key}?return=payment", buyer)[1]
        assert "Проверить статус" in waiting and "Купить навсегда" not in waiting
        settle(buyer, key, form)
        assert rights(key) == opened and view(link)["purchases"] == 1

    # The club opens one course of the set. Its group is no reason to stop the sale.
    selling(second, False)
    member, _ = join()
    link = create([*both, chat])
    assert "«Ритм» уже доступен по клубу." in page("/offers/" + link["id"], member)[1]
    assert rights(buy(member, link)) == {first: None, second: None, group: 30}

    # The club opens both.
    call(200, "courses/club", dict(kind="course", id=second, action="include"), author)
    member, membership = join()
    upgrade(member, both, {first: None, second: None}, "Ритм", "Тон", "открыт по клубу")
    finish(membership)
    spare = create(both)
    html = page("/offers/" + spare["id"], member)[1]
    assert "Курсы уже твои" in html and "Купить навсегда" not in html
    assert order(member, spare["id"], 409) == {"existingAccess": True}
    untouched(spare)

    # A purchase for a while. The words are about the term, there is no club.
    _, reader = account()
    month = buy(reader, create([course(first, days=30)]))
    longer = create([course(first, days=60)])
    assert page("/offers/" + longer["id"], reader)[0].endswith(f"/courses/{first}?published=1")
    assert order(reader, longer["id"], 409) == {"existingAccess": True}
    # A closed link does not send them away: what it offered is not theirs yet.
    closed = create([course(first)])
    left = order(reader, closed["id"])
    disable(closed)
    assert offered(closed["id"], reader) == dict(offers=[], methods=[], link=dict(state="disabled"))
    html = page("/orders/" + left, reader)[1]
    assert "Ссылка отключена" in html and "Курс уже твой" not in html
    upgrade(reader, [course(first), chat], {first: None, group: 30}, "Курс уже открыт тебе на срок")
    finish(month)
    link = create([course(first)])
    assert page("/offers/" + link["id"], reader)[0].endswith(f"/courses/{first}?published=1")
    untouched(link)

    # An owner of the course gets no group by a link: that goes through the support.
    _, owner = account()
    buy(owner, create([course(first)]))
    link = create([course(first), chat])
    assert "обратись в личную поддержку" in page("/offers/" + link["id"], owner)[1]
    assert order(owner, link["id"], 409) == {"existingAccess": True}
    untouched(link)
    disable(link)
    assert "Ссылка отключена" in page("/offers/" + link["id"], owner)[1]

    # Not for good, so the ordinary rule: one course is open by the club, the set leads to it, open or closed.
    call(200, "courses/club", dict(kind="course", id=second, action="archive"), author)
    member, _ = join()
    link = create([course(first, days=30), course(second, "Тон", days=None), chat])
    for closing in (lambda: None, lambda: disable(link)):
        closing()
        assert page("/offers/" + link["id"], member)[0].endswith(f"/courses/{first}?published=1")
    selling(second, True)
    checks.append("Навсегда покупает каждый, у кого не все курсы навсегда: по клубу, на срок и часть набора.")


def stranger(link, buyer=None):
    """What a guest and another person get, whatever they own: nothing about the product."""
    answer = dict(offers=[], methods=[], link=dict(state="other_account" if buyer else "sign_in"))
    for query in ("", "?plans=2", "?enrollment=1&plans=2"):
        assert call(200, f"commerce/offers/{link['id']}{query}", session=buyer) == answer
    location, html = page("/offers/" + link["id"], buyer)
    assert location == f"{web}/offers/{link['id']}", "The way to the course would name it"
    texts = [html]
    if buyer:
        assert order(buyer, link["id"], 409) == changed
        texts.append(json.dumps(call(200, "commerce/orders?enrollment=1&plans=2", session=buyer), ensure_ascii=False))
        texts.append(page("/orders", buyer)[1])
    for secret in (link["title"], "313,09", str(link["amount"]), *link["recipient"].values()):
        assert all(secret not in text for text in texts), secret


def chosen(first):
    """A course for one person. The others learn nothing, even when the course is already theirs."""
    selling(first, True)
    _, plain_reader = account()
    _, owner = account()
    buy(owner, create([course(first)], title="Для владельца"))
    member, _ = join(36200)
    others = (None, plain_reader, owner, member)

    # Its own title and price: the others have orders of their own for this course.
    conditions = terms(baseAmount=31309, materialsAmount=31309, supportAmount=0)
    fields = dict(title="Тайный курс", amount=31309)
    address, buyer = account()
    body = command([course(first)], conditions, recipient=dict(email=address.upper()), **fields)
    link = call(200, path, body, author)
    assert link["recipient"] == dict(email=address) and call(200, path, body, author) == link
    other = body | dict(recipient=dict(email="other@example.test"))
    refused("request_changed", other, 409)
    refused("purchase_terms_missing", command([course(first)], False, recipient=dict(email=address)))
    for person in others:
        stranger(link, person)
    assert "313,09" in page("/offers/" + link["id"], buyer)[1]
    key = buy(buyer, link)
    assert rights(key) == {first: None}
    assert page("/offers/" + link["id"], buyer)[0].endswith(f"/courses/{first}?published=1")
    for person in others:
        stranger(link, person)
    disable(link)
    for person in others:
        stranger(link, person)

    # The email changes after the attempt is admitted and before the bank hears of it.
    old, late = account()
    link = create([course(first)], conditions, recipient=dict(email=old), **fields)
    key = order(late, link["id"])
    body = payment_body(late, key)
    assert before_bank(lambda: call(409, "commerce/attempts", body, late), lambda: move(late, old))[0] == changed
    assert sent(key) == 0
    stranger(link, late)
    # Even the owner of the course hears only that the link is not theirs.
    buy(late, create([course(first)], title="Другой курс"))
    assert call(409, "commerce/attempts", body, late) == changed
    try:
        page("/orders/" + key, late)
        raise AssertionError("The order left by a former recipient is hidden")
    except HTTPError as error:
        assert error.code == 404 and "Тайный" not in error.read().decode()
    untouched(link)

    # The form is already open: it is paid and gives the course to the one who opened it.
    _, payer = account(own := f"payer-{uuid4().hex}@example.test")
    link = create([course(first)], conditions, recipient=dict(email=own), **fields)
    key = order(payer, link["id"])
    url = call(200, "commerce/attempts", payment_body(payer, key), payer)["url"]
    move(payer, own)
    assert offered(link["id"], payer) == dict(offers=[], methods=[], link=dict(state="busy", order=key))
    assert "Ждём ответ банка" in page("/orders/" + key, payer)[1]
    settle(payer, key, url, link["amount"])
    assert rights(key) == {first: None}
    checks.append(
        "Курс для одного получателя. Гость, чужой, владелец курса и участник клуба не узнали о продукте ничего. "
        "Смена почты остановила оплату до банка."
    )


with authorship():
    first, second = (publish_sample_course(author, title) for title in ("Ритм", "Тон"))
    plain = publish_test_offer(dict(title="Обычный курс", amount=15000, parts=[course(first)]), author)["id"]
    # Only the courses of ordinary offers have a sale to stop.
    publish_test_offer(dict(title="Второй курс", amount=15000, parts=[course(second, "Тон")]), author)
    creation(first, second, plain)
    sources(first, plain)
    with installation_server() as srv:
        asyncio.run(agent(srv, first, plain))
    stopped_sales(first, second, plain)
    one_place(first)
    members(first, second)
    for_good(first, second)
    chosen(first)

report_passed(296, "personal-course-links.json", checks)
