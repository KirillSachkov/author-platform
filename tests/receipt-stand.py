"""Exercise fiscal destinations and fulfillment independently of the login channel."""

from hashlib import sha256
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import publish_test_offer, status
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
from support_bank_fixture import attempt, container, notify, order_row, setup, wait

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


def create_offer():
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
            amount=37001,
            parts=[dict(kind="course", title="Натюрморт", id=course, days=None)],
        ),
        author,
    )
    return offer["id"], f"courses/{course}/lessons/{lesson}"


def browser_checkout(buyer, offer, login_email, destination, consent):
    from club_tariff_browser import tariff_browser

    with tariff_browser("receipt-148") as (browser, login, capture, proof):
        login(buyer, "/offers/" + offer)
        browser("set", "viewport", *("1280", "900") if login_email else ("390", "844"))
        field = '[name="receiptContact"]'
        assert (
            browser("eval", "!!document.querySelector('[name=receiptContact]:not([readonly])')")
            == "true"
        )
        assert browser("get", "value", field) == login_email
        browser("network", "route", "https://bank.example.test/**", "--body", '{"checkout":true}')
        submit = 'form[data-offer] button[type="submit"]'
        recording = not login_email
        if recording:
            browser("record", "start", str((proof / "receipt-phone.webm").resolve()))
        try:
            browser("click", field)
            browser("wait", "--text", "Почта или телефон для чека")
            browser("fill", field, "+1 202 555-012X")
            browser("click", submit)
            browser("wait", "input[name=receiptContact][aria-invalid=true]")
            assert browser("eval", "document.activeElement.name") == '"receiptContact"'
            if not login_email:
                capture("receipt-error")
            browser("fill", field, destination)
            browser("check", '[name="' + consent + '"]')
            assert browser("eval", "!sessionStorage.getItem('checkout-email')") == "true"
            if consent == "purchaseAcceptance":
                browser("select", '[name="method"]', "tbank")
            capture("receipt-edited" if login_email else "receipt-empty-login")
            browser("click", submit)
            browser("wait", "--fn", "location.hostname === 'bank.example.test'")
            url = browser("get", "url")
            assert url.startswith("https://bank.example.test/form/")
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


def edited_address():
    login_email, buyer = account()
    identity = expect(200, "account", session=buyer)[1]
    destination = f"receipt-{uuid4().hex}@example.test"
    offer, lesson = create_offer()
    aid, reference = browser_checkout(
        buyer, offer, login_email, destination.upper(), "purchaseAcceptance"
    )
    sale = dict(attempt=aid, reference=reference, amount=37001, connection="tbank")
    order = sql("SELECT order_id FROM commerce_attempts WHERE id=:'a'", a=aid)
    at_cashier(sale, "Init", destination)
    assert notify(sale) == (200, "OK")
    receipt(sale, 1)
    for _ in range(8):
        process()
        if sql("SELECT mail_state FROM commerce_purchases WHERE order_id=:'o'", o=order) == "sent":
            break
    expect(200, lesson, session=buyer)
    assert expect(200, "account", session=buyer)[1] == identity
    assert mailbox(login_email).count("Покупка доступна") == 1
    assert not mailbox(destination)
    assert sql("""SELECT count(*) FROM identity."user" WHERE email=:'e'""", e=destination) == "0"
    assert destination not in json.dumps(order_row(buyer, order))
    refund = dict(action="refund", connection="tbank", external_id=reference)
    assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    receipt(sale, 2)
    at_cashier(sale, "Cancel", destination)
    assert not mailbox(destination)
    checks.append(
        "В браузере заменили предложенную почту. Касса получила новый адрес для обоих чеков. Письмо о покупке ушло только на подтверждённую почту, второй кабинет не создан."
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

    for _ in range(8):
        process()
        if charged():
            break
    aid, reference, order = charged().split("|")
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
    process()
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
    edited_address()
    no_email_course()
    telegram_club()
finally:
    output(*operator, "revoke", data=owner_email)
print(json.dumps(checks, ensure_ascii=False))
