"""Exercise fiscal destinations and fulfillment independently of the login channel."""

from hashlib import sha256
import json
from time import monotonic
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from club_terms_fixture import configure_club
from cabinet_fixture import publish_test_offer, status
from controlled_evidence import report_passed
from identity_fixture import (
    account,
    begin,
    cookie,
    decide,
    expect,
    output,
    prefix,
    sql,
    start,
    user,
)
from support_bank_fixture import attempt, container, notify, order_row, setup

setup()
owner_email, author = account()
operator = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
checks = []


def telegram(person):
    proof, token = begin("login")
    assert start(person, token)["purpose"] == "login"
    decide(person, proof)
    return cookie(expect(200, prefix + "complete", proof)[0])


def process():
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        """import {processPurchases} from './dist/apps/server/modules/commerce/index.js';
         for (let step=0; step<4; step++) await processPurchases()""",
    )


def process_until(observe):
    deadline = monotonic() + 40
    while monotonic() < deadline:
        if result := observe():
            return result
        process()
    raise AssertionError("Expected purchase state was not reached")


def delivered(order, mail_state):
    return (
        sql(
            """SELECT issued AND mail_state=:'state' FROM commerce_purchases WHERE order_id=:'o'""",
            o=order,
            state=mail_state,
        )
        == "t"
    )


def receipt(sale, kind):
    number = 1_000_000_000 + uuid4().int % 1_000_000_000
    fiscal = dict(
        Type=kind, FiscalDocumentNumber=number, Url=f"https://fiscal.example.test/document/{number}"
    )
    for _ in range(2):
        assert notify(sale, "RECEIPT", **fiscal) == (200, "OK")
    return str(number)


def at_cashier(sale, action, destination):
    rows = output("docker", "exec", container, "cat", "/tmp/fiscal-destinations.jsonl")
    events = [json.loads(row) for row in rows.splitlines()]
    matching = [e for e in events if e["order"] == sale["attempt"] and e["action"] == action]
    assert len(matching) == 1
    assert matching[0]["field"] == ("Email" if "@" in destination else "Phone")
    assert matching[0]["digest"] == sha256(destination.encode()).hexdigest()


def create_offer(amount=37001):
    course = expect(200, "courses", dict(action="create", title="Натюрморт"), author)[1]["id"]
    lesson = expect(
        200,
        "courses",
        dict(
            action="addLesson",
            courseId=course,
            version=1,
            title="Мягкий свет",
            text="Поставь отражатель",
            publish=True,
        ),
        author,
    )[1]["materialId"]
    expect(200, "courses", dict(action="publishProgramme", courseId=course, version=2), author)
    offer = publish_test_offer(
        dict(
            title="Натюрморт",
            amount=amount,
            parts=[dict(kind="course", title="Натюрморт", id=course, days=None)],
        ),
        author,
    )
    return offer["id"], f"courses/{course}/lessons/{lesson}"


def submit_checkout(browser):
    selector = 'form[data-offer] button[type="submit"]'
    # At phone width the full terms can push the button below the fold.
    button = f"document.querySelector({json.dumps(selector)})"
    browser("eval", button + ".scrollIntoView({block:'center',behavior:'instant'})")
    browser(
        "wait",
        "--fn",
        "(() => {const button="
        + button
        + """;
        const box=button.getBoundingClientRect();
        return !button.disabled && button.contains(document.elementFromPoint(
          box.left+box.width/2, box.top+box.height/2));})()""",
    )
    browser("click", selector)


def browser_checkout(
    buyer, offer, login_email, destination, consent, *, member=False, stalled=None, foreign=None
):
    from club_tariff_browser import tariff_browser

    with tariff_browser("receipt-148") as (browser, login, capture, proof):
        login(buyer, "/offers/" + offer)
        browser("set", "viewport", *("1280", "900") if login_email else ("390", "844"))
        if member:
            browser("click", ".pform > details > summary")
        if stalled or foreign:
            previous = stalled["order"] if stalled else foreign
            browser("eval", f"sessionStorage.setItem('checkout-{offer}', '{previous}')")
        field = '[name="receiptContact"]'
        assert (
            browser("eval", "!!document.querySelector('[name=receiptContact]:not([readonly])')")
            == "true"
        )
        assert browser("get", "value", field) == login_email
        browser("network", "route", "https://bank.example.test/**", "--body", '{"checkout":true}')
        recording = consent == "consent"

        def fill_contact(value):
            if recording:
                # The clip should show how a buyer corrects the invalid value.
                browser("type", field, "--clear", "--delay", "85", "--", value)
            else:
                browser("fill", field, value)
            assert browser("get", "value", field) == value

        if recording:
            browser("record", "start", str((proof / "receipt-phone.webm").resolve()), "--fps", "10")
        try:
            browser("click", field)
            browser("wait", "--text", "Почта или телефон для чека")
            fill_contact("+1 202 555-012X")
            submit_checkout(browser)
            browser("wait", "input[name=receiptContact][aria-invalid=true]")
            assert browser("eval", "document.activeElement.name") == '"receiptContact"'
            if recording:
                capture("receipt-error")
            fill_contact(destination)
            if consent=="consent":
                browser("check", "[name=clubAcceptance]")
            browser("check", '[name="' + consent + '"]')
            assert browser("eval", "!sessionStorage.getItem('checkout-email')") == "true"
            if consent == "purchaseAcceptance":
                browser("select", '[name="method"]', "tbank")
            if member:
                capture("receipt-member-email" if login_email else "receipt-member-telegram")
            else:
                capture("receipt-edited" if login_email else "receipt-empty-login")
            submit_checkout(browser)
            if stalled:
                browser("wait", "[data-error]:not([hidden])")
                assert "указан другой контакт для чека" in browser("get", "text", "[data-error]")
                assert (
                    sql(
                        "SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",
                        o=stalled["order"],
                    )
                    == "1"
                )
                assert (
                    sql("SELECT count(*) FROM commerce_orders WHERE offer_id=:'id'", id=offer)
                    == "1"
                )
                output("docker", "exec", container, "touch", "/tmp/expire-" + stalled["attempt"])
                assert notify(stalled, "DEADLINE_EXPIRED") == (200, "OK")
                process_until(lambda: order_row(buyer, stalled["order"])["state"] == "failed")
                submit_checkout(browser)
            browser(
                "wait",
                "--fn",
                "location.hostname === 'bank.example.test' || !!document.querySelector('[data-error]:not([hidden])')",
            )
            url = browser("get", "url")
            assert url.startswith("https://bank.example.test/form/")
            browser("open", status["url"] + "/account")
            assert browser("eval", "!sessionStorage.getItem('checkout-email')") == "true"
            assert browser("eval", f"!sessionStorage.getItem('checkout-{offer}')") == "true"
            return url.split("/")[-2:]
        finally:
            if recording:
                browser("record", "stop")


def mailbox(address):
    with urlopen(status["mailboxUrl"] + "/api/v1/messages?limit=500", timeout=5) as response:
        return [
            message["Subject"]
            for message in json.load(response)["messages"]
            if any(recipient["Address"] == address for recipient in message["To"])
        ]


def member_course():
    offer, lesson = create_offer()
    course = lesson.split("/")[1]
    expect(200, "courses/club", dict(kind="course", id=course, action="include"), author)
    expect(200, "commerce/course-sales", dict(offer=offer, members=True), author)
    plan = str(uuid4())
    expect(
        200,
        "commerce/tariffs",
        dict(id=plan, months=6, recurring=False, amount=17000, notify=False),
        author,
    )
    foreign = None
    for login_email, buyer in (("", telegram(user + 3)), account()):
        club = str(uuid4())
        expect(
            200, "commerce/orders", dict(id=club, offer=plan, receiptContact="+12025550144"), buyer
        )
        paid = attempt(buyer, club, 17000, "test")
        assert notify(paid) == (200, "OK")
        expect(200, lesson, session=buyer)
        destination = "+12025550168"
        aid, ref = browser_checkout(
            buyer,
            offer,
            login_email,
            destination,
            "purchaseAcceptance",
            member=True,
            foreign=foreign,
        )
        sale = dict(attempt=aid, reference=ref, amount=37001, connection="tbank")
        at_cashier(sale, "Init", destination)
        assert notify(sale) == (200, "OK")
        receipt(sale, 1)
        order = sql("SELECT order_id FROM commerce_attempts WHERE id=:'a'", a=aid)
        assert order != foreign
        if foreign:
            expect(404, "commerce/orders/" + foreign + "/status", session=buyer)
        foreign = order
        process_until(lambda: delivered(order, "sent" if login_email else "skipped"))
        assert (
            sql(
                """SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='course'
             AND target_id=:'c' AND revoked_at IS NULL AND expires_at IS NULL""",
                o=order,
                c=course,
            )
            == "1"
        )
        assert (expect(200, "account", session=buyer)[1]["email"] or "") == login_email
    checks.append(
        "Участник клуба с почтой и без неё купил курс навсегда с выбранным телефоном для чека. У каждого сохранилось отдельное право на курс."
    )


def wrong_offer_link(buyer, order, contact):
    from club_tariff_browser import tariff_browser

    other, _ = create_offer()
    with tariff_browser("receipt-wrong-offer") as (browser, login, _, _):
        login(buyer, f"/offers/{other}#order-{order}")
        browser("wait", '[name="receiptContact"]')
        browser("fill", '[name="receiptContact"]', contact)
        browser("select", '[name="method"]', "tbank")
        browser("check", '[name="purchaseAcceptance"]')
        submit_checkout(browser)
        browser("wait", "[data-error]:not([hidden])")
        assert "Проверь состояние заказа" in browser("get", "text", "[data-error]")
        assert browser("eval", f"!sessionStorage.getItem('checkout-{other}')") == "true"
        assert sql("SELECT count(*) FROM commerce_orders WHERE offer_id=:'id'", id=other) == "0"


def interrupted_edit(buyer, order, offer, contact):
    from club_tariff_browser import tariff_browser

    path = f"/offers/{offer}"
    expected = f"/orders/{order}"
    with tariff_browser("receipt-interrupted") as (browser, login, _, _):
        login(buyer, path)
        browser("wait", '[name="receiptContact"]')
        browser("eval", f"location.hash='order-{order}'")
        browser("fill", '[name="receiptContact"]', contact)
        browser("select", '[name="method"]', "tbank")
        browser("check", '[name="purchaseAcceptance"]')
        browser("cookies", "clear")
        submit_checkout(browser)
        browser("wait", "--fn", "location.pathname === '/account'")
        assert (
            json.loads(browser("eval", "new URLSearchParams(location.search).get('returnTo')"))
            == expected
        )
        browser("open", status["url"] + path + "#order-" + order)
        browser("wait", "[data-sign-in]")
        destination = (
            "new URL(document.querySelector('[data-sign-in]').href).searchParams.get('returnTo')"
        )
        browser("wait", "--fn", f"{destination} === '{expected}'")
        browser("eval", "location.hash=''")
        browser("wait", "--fn", f"{destination} === '{path}'")
        browser("eval", f"location.hash='order-{order}'")
        browser("wait", "--fn", f"{destination} === '{expected}'")
        browser("click", "[data-sign-in]")
        browser("wait", "--fn", "location.pathname === '/account'")
        assert (
            json.loads(browser("eval", "new URLSearchParams(location.search).get('returnTo')"))
            == expected
        )
        assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=order) == "1"


def bank_return():
    from club_tariff_browser import tariff_browser

    buyer = telegram(user + 4)
    identity = expect(200, "account", session=buyer)[1]
    offer, lesson = create_offer(41024)
    order = str(uuid4())
    first_contact, next_contact = "+12025550107", "+12025550108"
    expect(200, "commerce/orders", dict(id=order, offer=offer, receiptContact=first_contact), buyer)
    first = attempt(buyer, order, 41024, "tbank")
    output("docker", "exec", container, "touch", "/tmp/expire-" + first["attempt"])
    assert notify(first, "DEADLINE_EXPIRED") == (200, "OK")
    process_until(lambda: order_row(buyer, order)["state"] == "failed")
    # Even a failed form still owns its contact while CheckOrder is outstanding.
    sql(
        "UPDATE commerce_attempts SET recheck_order=true,checked_at=now() WHERE id=:'a'",
        a=first["attempt"],
    )
    changed = dict(id=order, offer=offer, receiptContact=next_contact)
    assert expect(409, "commerce/orders", changed, buyer)[1] == dict(receiptChanged=True)
    assert (
        sql("SELECT receipt_contact FROM commerce_orders WHERE id=:'o'", o=order) == first_contact
    )
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'", a=first["attempt"])
    process_until(lambda: order_row(buyer, order)["state"] == "failed")
    wrong_offer_link(buyer, order, next_contact)
    interrupted_edit(buyer, order, offer, next_contact)
    # Exercise the actual return link in a clean browser without a stored order ID.
    with tariff_browser("receipt-return") as (browser, login, capture, _):
        login(buyer, "/orders/" + order + "?return=payment")
        browser("set", "viewport", "390", "844")
        browser("wait", "--text", "Оплата не прошла")
        assert browser("eval", f"!sessionStorage.getItem('checkout-{offer}')") == "true"
        browser("find", "text", "Изменить заказ", "click")
        browser("wait", '[name="receiptContact"]')
        browser("fill", '[name="receiptContact"]', next_contact)
        browser("select", '[name="method"]', "tbank")
        browser("check", '[name="purchaseAcceptance"]')
        capture("receipt-retry")
        browser("network", "route", "https://bank.example.test/**", "--body", '{"checkout":true}')
        submit_checkout(browser)
        browser("wait", "--fn", "location.hostname === 'bank.example.test'")
        aid, ref = browser("get", "url").split("/")[-2:]
    assert sql("SELECT order_id FROM commerce_attempts WHERE id=:'a'", a=aid) == order
    second = dict(attempt=aid, reference=ref, amount=41024, connection="tbank")
    at_cashier(first, "Init", first_contact)
    at_cashier(second, "Init", next_contact)
    for charge in (second, first):
        assert notify(charge) == (200, "OK")
        receipt(charge, 1)
    process_until(lambda: delivered(order, "skipped"))
    assert order_row(buyer, order)["payments"] == 2
    assert (
        sql(
            """SELECT count(*) FROM access_purchase_rights WHERE account_id=:'u' AND kind='course'
         AND target_id=:'c' AND revoked_at IS NULL""",
            u=identity["accountId"],
            c=lesson.split("/")[1],
        )
        == "1"
    )
    expect(200, lesson, session=buyer)
    checks.append(
        "После отказа исправили телефон в новом браузере. Два подтверждения дали один заказ и одно право."
    )


def edited_address():
    login_email, buyer = account()
    identity = expect(200, "account", session=buyer)[1]
    destination = f"receipt-{uuid4().hex}@example.test"
    offer, lesson = create_offer(41024)
    draft = str(uuid4())
    expect(200, "commerce/orders", dict(id=draft, offer=offer), buyer)
    stalled = attempt(buyer, draft, 41024, "tbank")
    aid, reference = browser_checkout(
        buyer, offer, login_email, destination.upper(), "purchaseAcceptance", stalled=stalled
    )
    assert aid != stalled["attempt"]
    assert sql("SELECT order_id FROM commerce_attempts WHERE id=:'a'", a=aid) == draft
    sale = dict(attempt=aid, reference=reference, amount=41024, connection="tbank")
    order = draft
    at_cashier(stalled, "Init", login_email)
    at_cashier(sale, "Init", destination)
    assert notify(sale) == (200, "OK")
    receipt(sale, 1)
    process_until(lambda: delivered(order, "sent"))
    expect(200, lesson, session=buyer)
    assert expect(200, "account", session=buyer)[1] == identity
    assert mailbox(login_email).count("Покупка доступна") == 1
    assert not mailbox(destination)
    assert sql("""SELECT count(*) FROM identity."user" WHERE email=:'e'""", e=destination) == "0"
    # The first form is now reported as paid late. Both payments must keep
    # their own cashier destination and share one purchase and one right.
    assert notify(stalled) == (200, "OK")
    receipt(stalled, 1)
    assert order_row(buyer, order)["payments"] == 2
    assert (
        sql(
            """SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o'
           AND kind='course' AND revoked_at IS NULL""",
            o=order,
        )
        == "1"
    )
    assert destination not in json.dumps(order_row(buyer, order))
    refund = dict(action="refund", connection="tbank", external_id=reference)
    assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    receipt(sale, 2)
    at_cashier(sale, "Cancel", destination)
    expect(200, lesson, session=buyer)
    assert (
        expect(200, "support", dict(refund, external_id=stalled["reference"]), author)[1]["status"]
        == "confirmed"
    )
    receipt(stalled, 2)
    at_cashier(stalled, "Cancel", login_email)
    expect(403, lesson, session=buyer)
    assert mailbox(login_email).count("Покупка доступна") == 1
    assert not mailbox(destination)
    checks.append(
        "После отказа исправили почту. При позднем подтверждении обе оплаты дали одно право. Для возвратов касса получила адрес каждой попытки. Письмо пришло только на почту входа, второй кабинет не создан."
    )


def telegram_club():
    destination, different = account(f"cash-{uuid4().hex[:8]}@example.test")
    before = mailbox(destination)
    unrelated = expect(200, "account", session=different)[1]
    buyer = telegram(user + 2)
    identity = expect(200, "account", session=buyer)[1]
    assert identity["email"] is None
    tariff, amount = str(uuid4()), 37999
    expect(
        200,
        "commerce/tariffs",
        dict(id=tariff, months=1, recurring=True, amount=amount, notify=False),
        author,
    )
    parent, ref = browser_checkout(buyer, tariff, "", destination, "consent")
    purchase = dict(attempt=parent, reference=ref, amount=amount, connection="tbank")
    at_cashier(purchase, "Init", destination)
    for _ in range(2):
        assert notify(purchase, RebillId=ref) == (200, "OK")
    receipt(purchase, 1)
    original = sql("SELECT order_id FROM commerce_attempts WHERE id=:'a'", a=parent)

    def period(purchase):
        return sql(
            """SELECT expires_at::text,revoked_at IS NULL FROM access_purchase_rights
        WHERE purchase_id=:'o' AND kind='club' AND account_id=:'u'""",
            o=purchase,
            u=identity["accountId"],
        )

    paid_period = period(original)
    assert paid_period.endswith("|t")
    first = expect(200, "commerce/subscription", session=buyer)[1]
    assert first["state"] == "active" and first["id"] == parent
    assert expect(200, "account", session=buyer)[1] == identity
    sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'a'", a=parent)

    def charged():
        return sql(
            """SELECT r.attempt_id,m.external_id,a.order_id
          FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id
          JOIN commerce_payments m ON m.attempt_id=a.id WHERE r.parent_attempt=:'p'""",
            p=parent,
        )

    aid, reference, order = process_until(charged).split("|")
    renewed = dict(attempt=aid, reference=reference, amount=amount, connection="tbank")
    at_cashier(renewed, "Init", destination)
    for _ in range(2):
        assert notify(renewed) == (200, "OK")
    receipt(renewed, 1)
    process()
    charges = output("docker", "exec", container, "cat", "/tmp/renewal-" + aid + ".jsonl")
    assert [
        json.loads(e)["amount"] for e in charges.splitlines() if json.loads(e)["action"] == "charge"
    ] == [amount]
    assert (
        sql(
            """SELECT count(*) FROM commerce_orders o
           JOIN commerce_purchases p ON p.order_id=o.id
           JOIN access_club_periods s ON s.purchase_id=o.id AND s.account_id=o.account_id
           WHERE o.account_id=:'id' AND o.email IS NULL AND o.receipt_contact=:'e'
           AND p.issued AND p.mail_state='skipped'""",
            id=identity["accountId"],
            e=destination,
        )
        == "2"
    )
    assert (
        sql(
            """SELECT count(*) FROM funnels.news_preference WHERE account_id=:'id'
               AND enabled""",
            id=identity["accountId"],
        )
        == "0"
    )
    assert expect(200, "account", session=different)[1] == unrelated
    assert not expect(200, "commerce/orders", session=different)[1]
    assert order_row(buyer, order)["receipt"] == "issued"
    assert expect(200, "account", session=buyer)[1] == identity
    assert mailbox(destination) == before
    refund = dict(action="refund", connection="tbank", external_id=reference)
    assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    receipt(renewed, 2)
    at_cashier(renewed, "Cancel", destination)
    assert order_row(buyer, order)["state"] == "refunded"
    assert period(original) == paid_period and period(order).endswith("|f")
    assert sum(o["issued"] for o in expect(200, "commerce/orders", session=buyer)[1]) == 1
    assert mailbox(destination) == before
    checks.append(
        "В Telegram без почты клуб оформлен с адресом другого кабинета для чека. Продление списало сумму один раз. После возврата за него сохранился первый период. Касса каждый раз получила тот же адрес. Кабинеты раздельны, подписки на новости и писем на этот адрес не появилось."
    )


def no_email_course():
    buyer = telegram(user)
    identity = expect(200, "account", session=buyer)[1]
    assert identity["email"] is None
    other_address, other = account()
    offer, lesson = create_offer()
    order = str(uuid4())
    body = dict(id=order, offer=offer)
    expect(400, "commerce/orders", body, buyer)
    for invalid in ("", "123", "one@two", "+1 202 555 0129x", {"email": other_address}, None):
        expect(400, "commerce/orders", dict(body, receiptContact=invalid), buyer)
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=order) == "0"
    expect(200, "commerce/orders", dict(body, receiptContact=other_address), buyer)
    request = dict(body, receiptContact=" +1 (202) 555-0129 ")
    assert expect(200, "commerce/orders", request, buyer)[1] == dict(id=order)
    expect(200, "commerce/orders", dict(body, receiptContact="+12025550129"), buyer)
    stale = dict(order=order, connection="tbank", receiptContact=other_address)
    assert expect(409, "commerce/attempts", stale, buyer)[1] == dict(receiptChanged=True)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=order) == "0"
    sale = attempt(buyer, order, 37001, "tbank")
    expect(409, "commerce/orders", dict(body, receiptContact=other_address), buyer)
    at_cashier(sale, "Init", "+12025550129")
    expect(200, "auth/sign-out", {}, buyer)
    expect(401, "account", session=buyer)
    for _ in range(2):
        assert notify(sale) == (200, "OK")
    paid = receipt(sale, 1)
    process_until(lambda: delivered(order, "skipped"))
    # No redirect or buyer browser is needed for delivery.
    assert (
        sql(
            """SELECT p.issued,p.mail_state,(SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'),
            (SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'id' AND account_id=:'buyer' AND revoked_at IS NULL)
            FROM commerce_purchases p WHERE p.order_id=:'id'""",
            id=order,
            a=sale["attempt"],
            buyer=identity["accountId"],
        )
        == "t|skipped|1|1"
    )
    assert sql("SELECT count(*) FROM commerce_recovery_queue WHERE id=:'id'", id=order) == "0"
    expect(403, lesson, session=other)
    expect(404, "commerce/orders/" + order + "/status", session=other)
    try:
        with urlopen(
            Request(
                status["url"] + "/orders/" + order + "?return=payment", headers={"Cookie": other}
            ),
            timeout=10,
        ):
            raise AssertionError("Another buyer opened the original order")
    except HTTPError as err:
        page = err.read().decode()
        assert err.code == 404 and "Натюрморт" not in page and "12025550129" not in page
    assert order not in json.dumps(expect(200, "commerce/orders", session=other)[1])
    restored = telegram(user)
    assert expect(200, "account", session=restored)[1] == identity
    row = order_row(restored, order)
    assert row["issued"] and row["payments"] == 1 and row["receipt"] == "issued"
    assert "12025550129" not in json.dumps(row)
    expect(200, lesson, session=restored)
    checks.append(
        "Курс оплачен без почты. Номер для чека не стал способом входа. Без открытой вкладки два уведомления дали один платёж и одно право. Другому кабинету возврат из банка показал 404."
    )
    refund = dict(action="refund", connection="tbank", external_id=sale["reference"])
    for _ in range(2):
        assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    refunded = receipt(sale, 2)
    at_cashier(sale, "Cancel", "+12025550129")
    details = expect(200, "support", dict(action="read", id=order), author)[1]
    assert details["order"]["email"] is None and "12025550129" not in json.dumps(details)
    assert {(r["kind"], r["documentId"]) for r in details["receipts"]} == {
        ("payment", paid),
        ("refund", refunded),
    }
    assert order_row(restored, order)["state"] == "refunded"
    expect(403, lesson, session=restored)
    checks.append(
        "На тот же телефон оформлен возврат. Касса вернула два вида чеков, повторы безопасны, доступ отозван."
    )


output(*operator, "grant", data=owner_email)
try:
    configure_club(author)
    bank_return()
    member_course()
    edited_address()
    no_email_course()
    telegram_club()
finally:
    output(*operator, "revoke", data=owner_email)
report_passed(148, "receipt-contact.json", checks)
