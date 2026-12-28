"""Sell by personal links against the owned PostgreSQL stand and the synthetic bank.

The author works through the API and MCP, buyers through the public checkout. Whatever a buyer
or a guest reads goes through `call` or `page`, which refuse the author's note."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from author_parity import request
from author_tls import connect, installation_server, setup as client_key
from cabinet_fixture import account, api, expect, output, sql, support_message, web
from club_restoration import prepare, renewals, settled
from club_terms_fixture import agree, edition
from controlled_evidence import report_passed
from identity_fixture import begin, decide, start, update, user
from stand_lock import hold_lock
from support_bank_fixture import attempt, container, notify, setup, wait

setup()
email, author = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
path = "commerce/personal-links"
note = "Заметка только для автора"
price = 21713
checks = []
bound = []


def call(code, route, body=None, session=None):
    result = expect(code, route, body, session)[1]
    assert note not in json.dumps(result, ensure_ascii=False), route
    return result


def page(route, buyer=None):
    headers = {"Cookie": buyer} if buyer else {}
    with urlopen(Request(web + route, headers=headers), timeout=10) as reply:
        html = reply.read().decode()
        assert note not in html, route
        return reply.url, html


def club(months=1, recurring=False, **discount):
    return dict(kind="club", months=months, recurring=recurring, **discount)


def command(product=None, **fields):
    return dict(id=str(uuid4()), product=product or club(), amount=price, note=note) | fields


def create(product=None, **fields):
    return expect(200, path, command(product, **fields), author)[1]


def view(link):
    links = expect(200, path, session=author)[1]["links"]
    return next(item for item in links if item["id"] == link["id"])


def disable(link):
    return expect(200, path + "/disable", dict(link=link["id"]), author)[1]


def expire(link):
    sql(
        "UPDATE commerce_personal_links SET expires_at=now()-interval '1 second' WHERE offer_id=:'id'",
        id=link["id"],
    )


def offered(offer, buyer=None):
    """What the page of an offer reads."""
    return call(200, f"commerce/offers/{offer}?enrollment=1&plans=2", session=buyer)


def state(link, buyer=None):
    return offered(link["id"], buyer)["link"]


def order(buyer, offer, code=200):
    key = str(uuid4())
    call(code, "commerce/orders", dict(id=key, offer=offer), buyer)
    return key


def buy(buyer, link, connection="test"):
    payment = attempt(buyer, order(buyer, link["id"]), link["amount"], connection)
    assert notify(payment) == (200, "OK")
    assert call(200, f"commerce/orders/{payment['order']}/status", session=buyer)["state"] == "issued"
    return payment


def attempts(*orders):
    """How many of these orders have gone to the bank."""
    return int(
        sql(
            "SELECT count(external_id) FROM commerce_attempts WHERE order_id=ANY(string_to_array(:'ids',',')::uuid[])",
            ids=",".join(orders),
        )
    )


def submissions():
    """The forms T-Bank was asked for."""
    log = output("docker", "exec", container, "sh", "-ec", "touch /tmp/bank-submissions.jsonl; cat /tmp/bank-submissions.jsonl")
    return len(log.splitlines())


def stopped():
    """How many requests wait for a lock."""
    return int(sql("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock'"))


def terms(**change):
    current = expect(200, "commerce/club-terms", session=author)[1]
    document = edition(current["edition"] + 1 if current else 1, **change)
    expect(200, "commerce/club-terms", document, author)


def enrollment(mode):
    setting = expect(200, "commerce/club-enrollment", session=author)[1]
    change = dict(mode=mode, revision=setting["revision"], window=None)
    assert expect(200, "commerce/club-enrollment", change, author)[1]["effective"] == mode


def sales(**switches):
    setting = expect(200, "commerce/club-sales", session=author)[1]
    expect(200, "commerce/club-sales", setting | switches, author)


def tariff(months=1):
    body = dict(id=str(uuid4()), months=months, recurring=False, amount=34500, notify=False)
    return expect(200, "commerce/tariffs", body, author)[1]["id"]


def catalogue():
    return {o["id"] for o in call(200, "commerce/offers?plans=2")["offers"]}


def in_server(session, route, body=None, **env):
    """The same application with other settings of the installation."""
    script = """
        import {readFileSync} from "node:fs";
        import {coursesReady} from "./dist/apps/server/modules/catalogue/index.js";
        import {handleCommerce} from "./dist/apps/server/modules/commerce/index.js";
        const {cookie,route,body} = JSON.parse(readFileSync(0,"utf8"));
        const reply = await handleCommerce(new Request("http://localhost/api/v1/commerce/" + route, {
          headers: {cookie, "content-type": "application/json"},
          method: body ? "POST" : "GET", body: body && JSON.stringify(body)}), async () => null, coursesReady);
        console.log(JSON.stringify([reply.status, await reply.json()]));
        process.exit();
    """
    flags = [item for key, value in env.items() for item in ("-e", f"{key}={value}")]
    data = json.dumps(dict(cookie=session, route=route, body=body))
    node = [container, "node", "--input-type=module", "-e", script]
    return json.loads(output("docker", "exec", "-i", *flags, *node, data=data))


def creation():
    """The command, its safe repeat and every reason not to create."""
    _, student = account()
    body = command(club(6, True), expiresAt="2099-01-02T10:00:00+03:00")
    for route, sent in ((path, None), (path, body), (path + "/disable", dict(link=str(uuid4())))):
        expect(401, route, sent)
        expect(403, route, sent, student)
    link = expect(200, path, body, author)[1]
    assert link["url"].endswith("/offers/" + link["id"]) and link["id"] != body["id"]
    fields = ("request", "amount", "limit", "note", "state", "purchases", "buyers", "disabledAt")
    assert {key: link[key] for key in fields} == dict(
        request=body["id"], amount=price, limit=1, note=note, state="open", purchases=0,
        buyers=[], disabledAt=None,
    )
    assert link["expiresAt"] == "2099-01-02T07:00:00.000Z" and link["product"] == body["product"]
    with ThreadPoolExecutor(2) as pool:
        same = pool.map(lambda _: expect(200, path, body, author)[1], range(2))
    assert list(same) == [link, link]
    for change in (dict(amount=price + 1), dict(note="Другая"), dict(limit=2), dict(product=club(6))):
        assert expect(409, path, body | change, author)[1] == {"error": "request_changed"}

    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    assert expect(422, path, command(expiresAt=past), author)[1] == {"error": "expiry_in_past"}
    for wrong in (
        command(club(None, True)),
        command(club(3)),
        command(amount=0),
        command(limit=0),
        command(kind="club"),
        command(dict(kind="course", id=str(uuid4()))),
    ):
        assert expect(400, path, wrong, author)[1] == {"error": "request_rejected"}
    assert expect(404, path + "/disable", dict(link=str(uuid4())), author)[1] == {"error": "link_not_found"}
    for env, product, reason in (
        (dict(CLUB_SALES_AUTHORIZED=""), club(), "club_sales_not_authorized"),
        (dict(TBANK_TERMINAL=""), club(1, True), "payment_method_missing"),
        (dict(BANK_DISABLED_METHODS="tbank,test"), club(), "payment_method_missing"),
    ):
        assert in_server(author, "personal-links", command(product), **env) == [422, {"error": reason}]
    terms(plans=[dict(months=1, recurring=False)])
    assert expect(422, path, command(club(6, True)), author)[1] == {"error": "club_terms_missing"}
    assert expect(200, path, body, author)[1]["id"] == link["id"], "A repeat needs no new permission"
    terms()

    # The permission of the installation is asked again when a buyer comes.
    ready = create()
    key = order(student, ready["id"])
    locked = dict(CLUB_SALES_AUTHORIZED="")
    code, quote = in_server(student, f"offers/{ready['id']}?plans=2", **locked)
    assert code == 200 and quote["offers"][0]["methods"] == []
    payload = agree(student, dict(order=key, connection="test"))
    assert in_server(student, "attempts", payload, **locked)[0] == 409
    assert in_server(student, "orders", dict(id=str(uuid4()), offer=ready["id"]), **locked)[0] == 409

    # The answer to a buyer names the agreed price after the discounted payments.
    pair = dict(discount=dict(regularAmount=59800, periods=1))
    for product, following in ((club(6, True, **pair), 59800), (club(6, True), price)):
        offer = offered(create(product)["id"], student)["offers"][0]
        assert (offer["amount"], offer["nextAmount"]) == (price, following)
    checks.append("Создание, безопасный повтор, отказ при другом теле и все причины отказа.")


async def agents(srv):
    """An agent sells by links only with the right to sell."""
    registry = expect(200, "delegation/profiles", session=author)[1]
    for name, grants in (("seller", ["read", "sales"]), ("editor", ["read", "draft", "publish", "payments"])):
        profile = dict(
            registry["endpoint"],
            accountId=registry["accountId"],
            action="register",
            fingerprint=client_key(srv, registry["endpoint"], name),
            grants=grants,
        )
        expect(200, "delegation/profiles", profile, author)
    async with connect(srv, "seller") as seller, connect(srv, "editor") as editor:
        body = command(club(12), limit=None)
        link = await request(seller, "sales", "createPersonalLink", link=body)
        assert link["url"].endswith("/offers/" + link["id"]) and link["limit"] is None
        assert await request(seller, "sales", "createPersonalLink", link=body) == link
        await request(seller, "sales", "createPersonalLink", link=body | dict(amount=1), error="request_changed")
        wrong = command(expiresAt="2020-01-01T00:00:00Z")
        await request(seller, "sales", "createPersonalLink", link=wrong, error="expiry_in_past")
        bound = await request(seller, "sales", "createPersonalLink", link=command(recipient=dict(email="agent@example.test")))
        assert bound["recipient"] == dict(email="agent@example.test")
        nobody = command(recipient=dict(telegram="@nobody_" + uuid4().hex[:8]))
        await request(seller, "sales", "createPersonalLink", link=nobody, error="recipient_unknown")
        denied = dict(error="permission_required")
        await request(editor, "sales", "createPersonalLink", link=command(), **denied)
        await request(editor, "sales", "personalLinks", **denied)
        await request(editor, "sales", "disablePersonalLink", link=link["id"], **denied)
        listed = await request(seller, "sales", "personalLinks")
        assert listed == expect(200, path, session=author)[1] and link in listed["links"]
        closed = await request(seller, "sales", "disablePersonalLink", link=link["id"])
        assert closed["state"] == "disabled" and closed["disabledAt"]
        assert await request(seller, "sales", "disablePersonalLink", link=link["id"]) == closed
        await request(seller, "sales", "disablePersonalLink", link=str(uuid4()), error="link_not_found")
    checks.append("Агент без права продаж не создаёт, не читает и не отключает ссылки.")


def closed_sales():
    """The link sells where ordinary offers do not, and stays out of every list."""
    enrollment("open")
    sales(month=True)
    plan = tariff()
    link = create(limit=None)
    assert plan in catalogue(), "A link retires no tariff"
    replacement = tariff()
    assert replacement in catalogue() and plan not in catalogue()
    link_id = link["id"]
    addresses = []

    def sold(ordinary, code):
        _, buyer = account()
        assert state(link, buyer) == {"state": "open"} and state(link) == {"state": "open"}
        order(buyer, ordinary, code)
        html = page("/offers/" + link_id, buyer)[1]
        assert "217,13" in html and f'data-offer="{link_id}"' in html
        assert replacement not in html, "No other tariffs beside a personal price"
        addresses.append(buy(buyer, link)["order"])

    sold(plan, 404)
    enrollment("closed")
    sold(replacement, 409)
    enrollment("waitlist")
    sold(replacement, 409)
    enrollment("open")
    sales(month=False)
    sold(replacement, 404)
    enrollment("closed")
    sold(replacement, 404)

    _, visitor = account()
    for session in (None, visitor):
        for query in ("", "?enrollment=1", "?enrollment=1&plans=2"):
            assert link_id not in json.dumps(call(200, "commerce/offers" + query, session=session))
        for route in ("/", "/club"):
            assert link_id not in page(route, session)[1], route
    sales(month=True)
    enrollment("open")
    assert link_id not in page("/club")[1] and link_id not in page("/offers/" + replacement, visitor)[1]

    # The previous release asks the database alone, about every order that is not paid.
    left = order(visitor, link_id)
    available = "SELECT commerce_tariff_available(offer_id,parts) FROM commerce_orders WHERE id=:'id'"
    assert sql(available, id=left) == "f"
    assert sql(available, id=order(visitor, replacement)) == "t"
    assert sql("SELECT count(*) FROM commerce_offers WHERE id=:'id'", id=link_id) == "0"

    shown = view(link)
    assert shown["purchases"] == 5 and [b["order"] for b in shown["buyers"]] == addresses
    assert all(b["email"].endswith("@example.test") and not b["refunded"] for b in shown["buyers"])
    checks.append(
        "Покупка при закрытом наборе, листе ожидания, выключенном сроке и новом тарифе. Обычные предложения закрыты. "
        "В каталоге и на странице клуба ссылки нет. Прежняя версия оплату не примет."
    )


def one_place():
    """Two buyers of a one-time link pay at the same moment."""
    link = create()
    people = [account() for _ in range(2)]
    orders = [order(buyer, link["id"]) for _, buyer in people]
    assert state(link)["state"] == "open", "An unpaid order takes no place"
    bodies = [agree(p[1], dict(order=key, connection="test")) for p, key in zip(people, orders)]

    def pay(at):
        return api("commerce/attempts", bodies[at], people[at][1])[::2]

    with ThreadPoolExecutor(2) as pool:
        # Both have been let through to the last step before either attempt is written.
        with hold_lock("LOCK TABLE commerce_attempts IN SHARE MODE"):
            answers = [pool.submit(pay, at) for at in range(2)]
            wait(lambda: stopped() == 2)
        answers = [answer.result() for answer in answers]
    assert sorted(code for code, _ in answers) == [200, 409], answers
    first = 0 if answers[0][0] == 200 else 1
    second = 1 - first
    assert answers[second][1] == {"enrollmentChanged": True}
    assert attempts(*orders) == 1
    (_, payer), (_, other) = people[first], people[second]
    assert state(link, payer) == dict(state="busy", order=orders[first])
    assert state(link, other) == state(link) == dict(state="busy")
    for buyer in (None, other):
        html = page("/offers/" + link["id"], buyer)[1]
        assert "По ссылке уже идёт оплата" in html
        assert "217,13" not in html and orders[first] not in html
    assert "По ссылке уже идёт оплата" in page("/orders/" + orders[second], other)[1]
    assert f"/orders/{orders[first]}" in page("/offers/" + link["id"], payer)[1]
    assert pay(first) == answers[first], "The payer returns to the same form"
    order(other, link["id"], 409)
    assert view(link)["state"] == "busy" and view(link)["purchases"] == 0

    form, reference = answers[first][1]["url"].split("/")[-2:]
    refusal = dict(attempt=form, reference=reference, amount=price, connection="test")
    assert notify(refusal, state="failed") == (200, "OK")
    assert state(link, other) == dict(state="open"), "A final refusal frees the place"
    payment = attempt(other, orders[second], price, "test")
    assert pay(first)[0] == 409
    assert notify(payment) == (200, "OK")
    assert state(link, other) == dict(state="used", order=orders[second])
    assert state(link, payer) == state(link) == dict(state="used")
    assert "Ссылка уже использована" in page("/offers/" + link["id"], payer)[1]
    assert "Ссылка уже оплачена" in page("/offers/" + link["id"], other)[1]
    assert pay(first)[0] == 409
    sold = view(link)
    assert sold["state"] == "used" and sold["purchases"] == 1
    assert sold["buyers"][0]["email"] == people[second][0]

    # The bank has not answered: the money may have been taken.
    lost = create(amount=36002)
    _, unlucky = account()
    body = agree(unlucky, dict(order=order(unlucky, lost["id"]), connection="test"))
    assert api("commerce/attempts", body, unlucky)[0] != 200
    assert state(lost) == dict(state="busy")
    checks.append("Из двух одновременных покупателей до банка дошёл один. Отказ освободил место, неизвестный исход – нет.")

    several = create(limit=2)
    crowd = [account()[1] for _ in range(3)]
    buy(crowd[0], several)
    assert state(several)["state"] == "open"
    waiting = order(crowd[2], several["id"])
    payment = attempt(crowd[1], order(crowd[1], several["id"]), price, "test")
    assert state(several, crowd[2]) == dict(state="busy")
    assert notify(payment) == (200, "OK")
    assert "Ссылка уже использована" in page("/orders/" + waiting, crowd[2])[1]
    assert view(several)["state"] == "used" and view(several)["purchases"] == 2
    # A refund gives the place back to no one.
    sql("UPDATE commerce_purchases SET revoked_at=now() WHERE order_id=:'id'", id=payment["order"])
    returned = view(several)
    assert returned["state"] == "used" and [b["refunded"] for b in returned["buyers"]] == [False, True]
    checks.append("Две покупки из двух. Возврат места не освободил.")


def closing():
    """The link closes between opening the page, the order, the form and the money."""
    link = create(expiresAt=(datetime.now(timezone.utc) + timedelta(hours=1)).isoformat())
    _, buyer = account()
    key = order(buyer, link["id"])
    body = agree(buyer, dict(order=key, connection="tbank"))
    before = submissions()
    expire(link)
    assert call(409, "commerce/attempts", body, buyer) == {"enrollmentChanged": True}
    order(buyer, link["id"], 409)
    assert submissions() == before and offered(link["id"], buyer) == dict(
        offers=[], methods=[], link=dict(state="expired")
    )
    for route in ("/offers/" + link["id"], "/orders/" + key):
        assert "Срок ссылки закончился" in page(route, buyer)[1]
    assert "217,13" not in page("/offers/" + link["id"], buyer)[1]

    link = create()
    key = order(buyer, link["id"])
    body = agree(buyer, dict(order=key, connection="test"))
    form, reference = call(200, "commerce/attempts", body, buyer)["url"].split("/")[-2:]
    payment = dict(attempt=form, reference=reference, amount=price, connection="test")
    assert disable(link)["state"] == "disabled"
    assert disable(link)["disabledAt"] == view(link)["disabledAt"]
    call(409, "commerce/attempts", body, buyer)
    assert "Ссылка отключена" in page("/offers/" + link["id"])[1]
    assert notify(payment) == (200, "OK")
    assert call(200, f"commerce/orders/{key}/status", session=buyer)["state"] == "issued"
    assert view(link)["state"] == "disabled" and view(link)["purchases"] == 1

    # The author disables the link after the attempt is admitted and before the bank hears of it.
    link = create()
    _, late = account()
    key = order(late, link["id"])
    body = agree(late, dict(order=key, connection="tbank"))
    before = submissions()
    with ThreadPoolExecutor(2) as pool:
        with hold_lock("LOCK TABLE commerce_attempts IN SHARE MODE"):
            paying = pool.submit(call, 409, "commerce/attempts", body, late)
            wait(lambda: stopped() == 1)
            stopping = pool.submit(disable, link)
            wait(lambda: stopped() == 2)
        assert stopping.result()["disabledAt"]
        paying.result()
    assert submissions() == before and attempts(key) == 0
    assert sql("SELECT status FROM commerce_attempts WHERE order_id=:'id'", id=key) == "failed"
    checks.append("Истечение и отключение закрыли новые попытки до банка. Открытая раньше форма завершилась доступом.")


def members():
    """A lifetime member needs no link. A paid term moves on by the usual rules."""
    _, member = account()
    buy(member, create(club(None)))
    link = create()
    assert offered(link["id"], member).get("openClub")
    assert page("/offers/" + link["id"], member)[0] == web + "/club"
    order(member, link["id"], 409)
    assert view(link)["state"] == "open" and view(link)["purchases"] == 0
    _, reader = account()
    buy(reader, link)
    before = expect(200, "courses/club", session=reader)[1]["expires"]
    half = create(club(6))
    buy(reader, half)
    after = expect(200, "courses/club", session=reader)[1]["expires"]
    grown = datetime.fromisoformat(after) - datetime.fromisoformat(before)
    assert timedelta(days=180) < grown < timedelta(days=185), grown
    checks.append("Бессрочный участник попал в клуб, ссылка цела. Оплаченный срок продлён.")


def due_renewal(parent):
    def reserved():
        renewals()
        return sql(
            """SELECT r.attempt_id FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id
               WHERE r.parent_attempt=:'p' AND a.external_id IS NOT NULL AND r.stage='charging'""",
            p=parent,
        )

    renewal = wait(reserved)
    settled(renewal)
    return renewal


def later_payments():
    """Money of a subscription sold by a link keeps coming after the link itself is over."""
    enrollment("closed")
    ends = dict(used=lambda link: None, expired=expire, disabled=disable)
    for outcome, end in ends.items():
        for first, survives in ((41001, True), (41002, False)):
            made = []

            def personal(months, amount, recurring, discount):
                limit = 1 if outcome == "used" else 5
                made.append(create(club(months, recurring, discount=discount), amount=amount, limit=limit))
                return made[0]["id"]

            buyer, parent, offer = prepare(personal, order, price=first)
            link = made[0]
            end(link)
            assert view(link)["state"] == outcome
            due_renewal(parent)
            subscription = call(200, "commerce/subscription", session=buyer)
            if survives:
                assert subscription["state"] == "active" and subscription["amount"] == 59800
            else:
                assert subscription["state"] == "declined"
                restore(buyer, parent, offer, first)
            after = view(link)
            assert after["state"] == outcome and after["purchases"] == len(after["buyers"]) == 1
            made.clear()
    checks.append(
        "Автопродление и восстановление идут по прежним условиям после использования, срока и отключения, мест не занимают."
    )


def restore(buyer, parent, offer, amount):
    quote = call(200, f"commerce/offers/{offer}?restore={parent}&enrollment=1&plans=2", session=buyer)["offers"][0]
    assert quote["amount"] == amount and quote["nextAmount"] == 59800 and quote["methods"] == ["tbank"]
    key = str(uuid4())
    call(200, "commerce/orders", dict(id=key, offer=offer, restore=parent), buyer)
    consent = dict(mode="recurring-card", offer=offer, amount=59800, nextDate=quote["nextDate"])
    body = agree(buyer, dict(order=key, connection="tbank", consent=consent))
    form, reference = call(200, "commerce/attempts", body, buyer)["url"].split("/")[-2:]
    payment = dict(attempt=form, reference=reference, amount=amount, connection="tbank")
    assert notify(payment, RebillId=reference) == (200, "OK")
    renewed = call(200, "commerce/subscription", session=buyer)
    assert renewed["id"] == form and renewed["state"] == "active"


def stranger(link, buyer=None):
    """What a guest and another person get: no recipient, product, title or price.

    The panel of the stand names a month and a lifetime itself, so these links sell a year."""
    answer = dict(state="other_account" if buyer else "sign_in")
    texts = []
    for query in ("", "?plans=2", "?enrollment=1", "?enrollment=1&plans=2"):
        reply = call(200, f"commerce/offers/{link['id']}{query}", session=buyer)
        assert reply == dict(offers=[], methods=[], link=answer), reply
    location, html = page("/offers/" + link["id"], buyer)
    assert location == f"{web}/offers/{link['id']}"
    assert ("Ссылка не для этого кабинета" if buyer else "Войди, чтобы открыть предложение") in html
    texts.append(html)
    if buyer:
        assert call(409, "commerce/orders", dict(id=str(uuid4()), offer=link["id"]), buyer) == {"enrollmentChanged": True}
        call(409, "commerce/club-presentation", dict(offer=link["id"]), buyer)
        texts.append(json.dumps(call(200, "commerce/orders?enrollment=1&plans=2", session=buyer), ensure_ascii=False))
        texts.append(page("/orders", buyer)[1])
    else:
        assert f"/account?returnTo=%2Foffers%2F{link['id']}" in html
    for secret in filter(None, (link["title"], "217,13", str(price), *link["recipient"].values())):
        assert all(secret not in text for text in texts), secret


def missing(route, buyer):
    try:
        page(route, buyer)
    except HTTPError as error:
        return error.code == 404 and "217,13" not in error.read().decode()
    return False


def mailed(address, subject):
    def code():
        try:
            return re.search(r"\b\d{6}\b", support_message(address, subject)).group()
        except AssertionError:
            return None

    return wait(code)


def move(buyer, old):
    """The person confirms another email for the same cabinet."""
    new = f"moved-{uuid4().hex}@example.test"
    change = expect(200, "account/contact/begin", dict(kind="email", current="email", email=new), buyer)[1]["id"]
    expect(200, "account/contact/current", dict(id=change, code=mailed(old, "Смена почты")), buyer)
    done = expect(200, "account/contact/next", dict(id=change, code=mailed(new, "Подтверждение новой почты")), buyer)[1]
    assert done["state"] == "done"
    return new


def connect_telegram(buyer, person):
    proof, token = begin("link", buyer)
    start(person, token)
    decide(person, proof)
    expect(200, "auth/telegram/complete", proof, buyer)


def chosen():
    """A link for one person, by email and by Telegram."""
    enrollment("closed")
    # The cabinet does not exist yet, and its email is entered in another case.
    address = f"chosen-{uuid4().hex}@example.test"
    body = command(club(12), recipient=dict(email=address.upper()))
    link = expect(200, path, body, author)[1]
    assert link["recipient"] == dict(email=address) and view(link) == link
    assert expect(200, path, body, author)[1] == link
    for change in (dict(recipient=dict(email="other@example.test")), dict(recipient=None)):
        sent = {k: v for k, v in (body | change).items() if v is not None}
        assert expect(409, path, sent, author)[1] == {"error": "request_changed"}
    _, other = account()
    lifetime = account()[1]
    buy(lifetime, create(club(None), amount=36100))
    stranger(link)
    stranger(link, other)
    stranger(link, lifetime)
    # Not even that the club cannot be sold now.
    terms(plans=[dict(months=6, recurring=False)])
    stranger(link, other)
    terms()
    # An older client does not know a lifetime plan: its refusal would name the product.
    forever = create(club(None), recipient=dict(email=address))
    assert call(200, "commerce/offers/" + forever["id"], session=other)["link"] == dict(state="other_account")
    _, buyer = account(address)
    assert state(link, buyer) == dict(state="open") and "217,13" in page("/offers/" + link["id"], buyer)[1]
    # The return after the sign-in leads to the offer.
    assert page(f"/account?returnTo=%2Foffers%2F{link['id']}", buyer)[0] == f"{web}/offers/{link['id']}"
    buy(buyer, link)
    assert state(link, buyer)["state"] == "used" and view(link)["buyers"][0]["email"] == address
    stranger(link, other)
    stranger(link)
    disable(link)
    stranger(link, other)
    bound.append("Почта в другом регистре, кабинет создан после ссылки. Гость, чужой и бессрочный участник не узнали ни товара, ни цены, ни получателя.")

    # Telegram: the number itself, and a name which the bot turns into the number once.
    name = "sample_" + uuid4().hex[:10]
    update(user, "/start", name=dict(first_name="Анна", username=name))
    numbered = create(club(12), recipient=dict(telegram=str(user)))
    assert numbered["recipient"] == dict(telegram=str(user), username=None)
    entered = "@" + name.upper()
    body = command(club(12), recipient=dict(telegram=entered))
    named = expect(200, path, body, author)[1]
    assert named["recipient"] == dict(telegram=str(user), username=entered)
    nobody = command(club(12), recipient=dict(telegram="@" + name[:-1]))
    assert expect(422, path, nobody, author)[1] == {"error": "recipient_unknown"}
    update(user + 1, "/start", name=dict(first_name="Вера", username=name))
    assert expect(422, path, command(club(12), recipient=dict(telegram=entered)), author)[1] == {"error": "recipient_ambiguous"}
    assert expect(200, path, body, author)[1] == named
    update(user, "/start", name=dict(first_name="Анна", username=name + "_new"))
    later = create(club(12), recipient=dict(telegram=entered))
    assert later["recipient"]["telegram"] == str(user + 1)
    assert view(named)["recipient"] == named["recipient"], "The name has passed on, the person is the same"
    _, reader = account()
    connect_telegram(other, user + 1)
    stranger(named, reader)
    connect_telegram(reader, user)
    stranger(later, reader)
    for item in (numbered, named):
        stranger(item, other)
        assert state(item, reader) == dict(state="open")
        buy(reader, item)
    bound.append("Telegram по номеру и имени. Неизвестное и неоднозначное имя отклонены, повтор команды вернул ту же ссылку.")


def moved():
    """The contact changes between opening the page and paying."""
    old, buyer = account()
    link = create(club(12), recipient=dict(email=old))
    key = order(buyer, link["id"])
    body = agree(buyer, dict(order=key, connection="tbank"))
    before = submissions()
    # Already admitted to the last step, before the bank hears of the payment.
    with ThreadPoolExecutor(1) as pool:
        with hold_lock("LOCK TABLE commerce_attempts IN SHARE MODE"):
            paying = pool.submit(call, 409, "commerce/attempts", body, buyer)
            wait(lambda: stopped() == 1)
            now = move(buyer, old)
        assert paying.result() == {"enrollmentChanged": True}
    assert call(409, "commerce/attempts", body, buyer) == {"enrollmentChanged": True}
    assert submissions() == before and attempts(key) == 0
    stranger(link, buyer)
    assert missing("/orders/" + key, buyer)
    call(409, "commerce/club-presentation", dict(order=key), buyer)
    expect(404, f"commerce/orders/{key}/club-agreement", session=buyer)
    assert view(link)["state"] == "open"

    # The form is open at the bank: the payer still sees the order and gets the access.
    link = create(club(12), recipient=dict(email=now), limit=2)
    payment = attempt(buyer, order(buyer, link["id"]), price, "test")
    move(buyer, now)
    own = payment["order"]
    assert state(link, buyer) == dict(state="other_account", order=own)
    assert f"/orders/{own}" in page("/offers/" + link["id"], buyer)[1]
    listed = call(200, "commerce/orders?enrollment=1&plans=2", session=buyer)
    assert [o["link"] for o in listed if o["id"] == own] == [dict(state="other_account")]
    assert "217,13" in page("/orders/" + own, buyer)[1]
    order(buyer, link["id"], 409)
    assert notify(payment) == (200, "OK")
    assert call(200, f"commerce/orders/{own}/status", session=buyer)["state"] == "issued"
    assert "Ты в клубе" in page("/orders/" + own, buyer)[1]
    assert view(link)["purchases"] == 1
    bound.append("После смены почты новая попытка не дошла до банка, неоплаченный заказ скрыт. Открытая раньше форма дала доступ.")

    # A subscription keeps its terms whoever the person has become.
    enrollment("closed")
    for first, survives in ((41001, True), (41002, False)):
        made = []

        def personal(months, amount, recurring, discount):
            address = sql('SELECT email FROM identity."user" ORDER BY "createdAt" DESC LIMIT 1')
            link = create(club(months, recurring, discount=discount), amount=amount, recipient=dict(email=address))
            made.append(address)
            return link["id"]

        subscriber, parent, offer = prepare(personal, order, price=first)
        move(subscriber, made[0])
        due_renewal(parent)
        subscription = call(200, "commerce/subscription", session=subscriber)
        if survives:
            assert subscription["state"] == "active" and subscription["amount"] == 59800
        else:
            assert subscription["state"] == "declined"
            restore(subscriber, parent, offer, first)
    bound.append("Продление и восстановление прошли после смены почты.")


output(*role, "grant", data=email)
try:
    if not expect(200, "commerce/club-terms", session=author)[1]:
        assert expect(422, path, command(), author)[1] == {"error": "club_terms_missing"}
    terms()
    enrollment("closed")
    creation()
    with installation_server() as srv:
        asyncio.run(agents(srv))
    closed_sales()
    one_place()
    closing()
    members()
    later_payments()
    chosen()
    moved()
    enrollment("open")
finally:
    output(*role, "revoke", data=email)

report_passed(294, "personal-links.json", checks)
report_passed(295, "personal-links-recipient.json", bound)
