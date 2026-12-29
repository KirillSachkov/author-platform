"""Public club checkout against an isolated bank. Run with the commerce profile."""
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import secrets
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from offer_admission import check_delivery, check_tariff
from club_terms_fixture import configure_club, agree, agreed_change
from cabinet_fixture import account, expect, output, revision, sql, status, web
from support_bank_fixture import checkout as course_checkout, container, setup, notify, wait, attempt as start_payment

setup()
email, author = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
token = secrets.token_urlsafe(32)
path = "commerce/tariffs"
checks = []


def agent(command, code=200):
    req = Request(web + "/api/v1/" + path, data=json.dumps(command).encode(),
                  headers={"Content-Type": "application/json", "Origin": web, "Authorization": "Bearer " + token})
    try:
        response = urlopen(req)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (response.status, code)
        return json.load(response)


def call(route, buyer, body=None):
    return expect(200, "commerce/" + route, body, buyer)[1]


def call_club(buyer):
    return expect(200, "courses/club", session=buyer)[1]


def plan(months, amount, periods):
    return dict(id=str(uuid4()), amount=amount, months=months, recurring=True,
                discount=dict(regularAmount=65000, periods=periods), notify=False)


def blocked_checkout(buyer, tariff, message, draft=None, prepared=None):
    offer = tariff["id"]
    quote = call("offers/" + offer, buyer)["offers"][0]
    if draft is None:
        draft = str(uuid4())
        call("orders", buyer, dict(id=draft, offer=offer))
    body = prepared or agree(buyer,dict(order=draft, connection="tbank"))
    if tariff["recurring"] and not prepared:
        body["consent"] = dict(mode="recurring-card", offer=offer, amount=quote["nextAmount"], nextDate=quote["nextDate"])
    expect(409, "commerce/attempts", body, buyer)
    assert quote["methods"] == [], (message, quote["methods"])
    for route in ["/offers/" + offer, "/orders/" + draft]:
        with urlopen(Request(web + route, headers={"Cookie": buyer})) as page:
            html = page.read().decode()
            assert message in html and "data-offer=" not in html and "data-order=" not in html, route


def verify_unsettled_prepayment(recurring):
    _, buyer = account()
    once = dict(plan(6, 41053, 1), recurring=False)
    agent(once)
    first, second = str(uuid4()), str(uuid4())
    for order in [first, second]:
        call("orders", buyer, dict(id=order, offer=once["id"]))
    # The bank accepted the first request but lost its reply. No recurring consent exists.
    expect(503, "commerce/attempts", agree(buyer,dict(order=first, connection="test")), buyer)
    attempt = sql("SELECT id FROM commerce_attempts WHERE order_id=:'o' AND status='unknown'", o=first)
    assert attempt and call("subscription", buyer) is None
    own = next(o for o in call("orders", buyer) if o["id"] == first)
    assert own["state"] == "unknown" and own["methods"] == []
    assert "paymentOrder" not in own and "renewalBlocked" not in own
    expect(409, "commerce/attempts", agree(buyer,dict(order=first, connection="test")), buyer)
    notice = "Уточняем результат списания в банке"
    blocked_checkout(buyer, once, notice, second)
    blocked_checkout(buyer, recurring, notice)
    for route in ["/offers/" + once["id"], "/orders/" + second]:
        with urlopen(Request(web + route, headers={"Cookie": buyer})) as page:
            html = page.read().decode()
            assert f'href="/orders/{first}"' in html and "/club#renewal-name" not in html
    if "--browser" in sys.argv:
        from club_tariff_browser import check_prepayment
        check_prepayment(buyer, once["id"], first)
        checks.append("На телефоне покупатель открыл статус первого заказа прямо со страницы разовой оплаты.")
    for state, recheck in [("authorized", False), ("failed", True)]:
        sql("UPDATE commerce_attempts SET status=:'state',recheck_order=:'r' WHERE id=:'a'", state=state, r=recheck, a=attempt)
        blocked_checkout(buyer, once, notice, second)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=second) == "0"

    # An unrelated course can be paid while the club is on hold, and vice versa.
    course = expect(200, "courses", dict(action="create", title="Рисунок"), author)[1]["id"]
    expect(200, "courses", dict(action="addLesson", courseId=course, version=1, title="Линии", text="Тест", publish=True), author)
    expect(200, "courses", dict(action="publishProgramme", courseId=course, version=2), author)
    other = course_checkout(author, buyer, course, 15000)
    sql("UPDATE commerce_attempts SET recheck_order=true,checked_at=now() WHERE id=:'a'", a=other["attempt"])
    sql("UPDATE commerce_attempts SET status='unknown',recheck_order=false,checked_at='-infinity' WHERE id=:'a'", a=attempt)
    workers()
    assert sql("SELECT status='failed' AND NOT recheck_order FROM commerce_attempts WHERE id=:'a'", a=attempt) == "t"
    assert call("orders/" + other["order"] + "/status", buyer)["state"] == "unknown"
    assert "tbank" in call("offers/" + once["id"], buyer)["offers"][0]["methods"]
    start_payment(buyer, second, 41053, "tbank")
    checks.append("После потери ответа разовая оплата клуба ждала сверки. Другой заказ клуба стал доступен после отказа банка. Заказ курса не мешал.")


def checkout(buyer, tariff, next_amount, alternative=None):
    offer = tariff["id"]
    quote = call("offers/" + offer, buyer)["offers"][0]
    assert quote["methods"] == ["tbank"]
    assert quote["amount"] == tariff["amount"] and quote["nextAmount"] == next_amount
    assert quote["nextDate"] == quote["clubExpiry"][:10]
    order = str(uuid4())
    call("orders", buyer, dict(id=order, offer=offer))
    consent = dict(mode="recurring-card", offer=offer, amount=next_amount, nextDate=quote["nextDate"])
    body = agree(buyer,dict(order=order, connection="tbank", consent=consent))
    expect(409, "commerce/attempts", dict(body, consent=dict(consent, amount=1)), buyer)
    attempt, ref = call("attempts", buyer, body)["url"].split("/")[-2:]
    payment = dict(attempt=attempt, reference=ref, amount=tariff["amount"], connection="tbank")
    if alternative:
        assert call("subscription", buyer)["state"] == "pending"
        blocked_checkout(buyer, alternative, "У тебя уже есть неоплаченный заказ клуба")
        assert call("attempts", buyer, body)["url"].endswith(attempt + "/" + ref)
        with urlopen(Request(web + "/orders/" + order, headers={"Cookie": buyer})) as page:
            assert 'data-order="' + order + '"' in page.read().decode()
        for state, recheck in [("unknown", False), ("authorized", False), ("pending", True)]:
            sql("UPDATE commerce_attempts SET status=:'state',recheck_order=:'r' WHERE id=:'a'", state=state, r=recheck, a=attempt)
            expect(409, "commerce/attempts", body, buyer)
            blocked_checkout(buyer, alternative, "Уточняем результат списания в банке")
        sql("UPDATE commerce_attempts SET status='pending',recheck_order=false WHERE id=:'a'", a=attempt)
        assert notify(payment) == (200, "OK")
        assert call("subscription", buyer)["state"] == "binding_missing"
        blocked_checkout(buyer, alternative, "Банк пока не подтвердил привязку карты")
        assert notify(payment, "AUTHORIZED", RebillId=ref) == (200, "OK")
    for _ in range(2):
        assert notify(payment, RebillId=ref) == (200, "OK")
    sub = call("subscription", buyer)
    assert sub["id"] == attempt and sub["state"] == "active" and sub["amount"] == next_amount
    assert sub["next_due"][:10] == quote["nextDate"]
    return attempt


def workers():
    script = """const {processPurchases} = await import('./dist/apps/server/purchases.js');
      await Promise.all([processPurchases(),processPurchases()]);
      await processPurchases();"""
    output("docker", "exec", container, "node", "--input-type=module", "-e", script)


def bank_events(attempt):
    events = output("docker", "exec", container, "cat", "/tmp/renewal-" + attempt + ".jsonl")
    return [json.loads(e) for e in events.splitlines()]


def charges(attempt):
    return [e["amount"] for e in bank_events(attempt) if e["action"] == "charge"]


def renew(parent, amount, due="now", *, paid=True):
    exact_due = sql("UPDATE commerce_club_consents SET next_due=:'due'::timestamptz WHERE parent_attempt=:'p' RETURNING next_due",
                    p=parent, due=due)
    workers()
    row = wait(lambda: sql("""SELECT r.attempt_id FROM commerce_club_renewals r
        WHERE parent_attempt=:'p' AND due=:'due'
          AND (NOT :'paid'::boolean OR EXISTS (SELECT FROM commerce_payments m
            WHERE m.attempt_id=r.attempt_id AND m.amount=:'amount'))""", p=parent, due=exact_due, paid=paid, amount=amount))
    actual = charges(row)
    assert actual == [amount], actual
    return row


def verify_missing_group(tariff):
    _, buyer = account()
    order = str(uuid4())
    call("orders", buyer, dict(id=order, offer=tariff["id"]))
    date = call("offers/"+tariff["id"], buyer)["offers"][0]["nextDate"]
    consent = dict(mode="recurring-card", offer=tariff["id"], amount=tariff["amount"], nextDate=date)
    parent, ref = call("attempts", buyer, agree(buyer, dict(order=order, connection="tbank", consent=consent)))["url"].split("/")[-2:]
    def unavailable():
        group = dict(kind="community", title="Мастерская", days=None, id=str(uuid4()))
        sql("UPDATE commerce_orders SET parts=parts||:'group'::jsonb WHERE id=:'o'", o=order, group=json.dumps([group]))
    unavailable()
    payment = dict(attempt=parent, reference=ref, amount=tariff["amount"], connection="tbank")
    assert notify(payment, RebillId=ref) == (200,"OK")
    assert sql("SELECT NOT issued AND issue_after>now() FROM commerce_purchases WHERE order_id=:'o'",o=order)=="t"
    assert sql("SELECT state FROM commerce_club_consents WHERE parent_attempt=:'p'",p=parent)=="pending"
    assert call("subscription",buyer)["state"]=="issuing"
    with urlopen(Request(web+"/club",headers={"Cookie":buyer})) as page:
        html=page.read().decode()
        assert "Готовим доступ в клуб" in html and "Банк пока не подтвердил привязку карты" not in html
    sql("""UPDATE commerce_orders SET parts=parts-(-1) WHERE id=:'o';
        UPDATE commerce_purchases SET issue_after='epoch' WHERE order_id=:'o'""",o=order)
    workers()
    assert call("subscription",buyer)["state"]=="active"
    unavailable()
    sql("UPDATE commerce_club_consents SET next_due=now(),current_tariff=NULL WHERE parent_attempt=:'p'",p=parent)
    workers()
    assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'",p=parent)=="0"
    call("subscription/cancel", buyer, dict(id=parent))


def verify_authorizing(year):
    _, buyer = account()
    parent = checkout(buyer, year, 48000)
    once = dict(plan(6, 41055, 1), recurring=False)
    agent(once)
    order = str(uuid4())
    call("orders", buyer, dict(id=order, offer=once["id"]))
    card = start_payment(buyer, order, 41055, "tbank")
    for status in ["NEW", "FORM_SHOWED"]:
        assert notify(card, status) == (200, "OK")
        assert start_payment(buyer, order, 41055, "tbank") == card

    # Only CheckOrder + GetState sees that authorization started on the open form.
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'", a=card["attempt"])
    workers()
    assert dict(action="state", status="AUTHORIZING") in bank_events(card["attempt"])
    sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'p'", p=parent)
    workers()
    renewal = sql("SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent)
    actual = charges(renewal) if renewal else []
    assert actual == [], actual
    assert call("orders/" + order + "/status", buyer)["state"] == "unknown"
    blocked_checkout(buyer, once, "Уточняем результат списания в банке")
    output("docker", "exec", container, "touch", "/tmp/resolve-" + card["attempt"])
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'", a=card["attempt"])
    workers()
    assert call("subscription", buyer)["state"] == "prepaid"
    checks.append("Открытую форму можно продолжить. После начала авторизации банк не получил запрос на продление. Сверка подтвердила предоплату.")


def verify_due_prepayment(year):
    def due(parent):
        sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'p'", p=parent)

    def renewal(parent):
        return sql("SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent)

    def prepay(member, amount):
        once = dict(plan(6, amount, 1), recurring=False)
        agent(once)
        order = str(uuid4())
        call("orders", member, dict(id=order, offer=once["id"]))
        expect(503, "commerce/attempts", agree(member,dict(order=order, connection="test")), member)
        attempt = sql("SELECT id FROM commerce_attempts WHERE order_id=:'o' AND status='unknown'", o=order)
        assert attempt
        return dict(attempt=attempt, reference="lost-" + attempt, connection="test", amount=amount)

    _, first = account()
    _, second = account()
    _, third = account()
    prepared, retry, neighbor = [checkout(member, year, 48000) for member in [first, second, third]]
    due(prepared)
    output("docker", "exec", container, "node", "--input-type=module", "-e", """
        const r = await import('./dist/apps/server/modules/commerce/adapters/renewals.js');
        await r.reserveRenewal(process.env.TBANK_TERMINAL);
        await r.prepareRenewal(process.env.TBANK_TERMINAL);""")
    ready = renewal(prepared)
    assert [event["action"] for event in bank_events(ready)] == ["init"]
    confirmed = prepay(first, 41054)
    declined = prepay(second, 41053)
    due(retry)
    due(neighbor)
    # Run only the renewal loop while the bank's replies are outstanding.
    output("docker", "exec", container, "node", "--input-type=module", "-e", """
        const {processRenewal} = await import('./dist/apps/server/modules/commerce/index.js');
        for (let i=0; i<3; i++) await processRenewal();""")
    actual = charges(ready)
    assert actual == [], actual
    assert not renewal(retry) or charges(renewal(retry)) == []
    assert charges(renewal(neighbor)) == [48000]
    assert notify(confirmed) == (200, "OK")
    assert call("subscription", first)["state"] == "prepaid"
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'", a=declined["attempt"])
    workers()
    assert sql("SELECT status FROM commerce_attempts WHERE id=:'a'", a=declined["attempt"]) == "failed"
    workers()
    assert charges(renewal(retry)) == [48000]
    assert charges(ready) == [] and charges(renewal(neighbor)) == [48000]
    checks.append("Сверка разовой оплаты приостановила списание даже после подготовки продления. Соседняя подписка продлилась. Позднее подтверждение остановило продление, отказ банка разрешил одно списание.")


def verify_superseded(parent, due, buyer):
    old, order = sql("""SELECT a.id,a.order_id FROM commerce_club_renewals r
        JOIN commerce_attempts a ON a.id=r.attempt_id JOIN commerce_orders o ON o.id=a.order_id
        WHERE parent_attempt=:'p' AND superseded_due=:'due' AND o.amount=65000 AND stage='closed'
        AND NOT EXISTS (SELECT FROM commerce_payments WHERE attempt_id=a.id)""", p=parent, due=due).split("|")
    def history():
        return call("orders/" + order + "/status", buyer)["state"]

    def pending():
        return sql("SELECT count(*) FROM commerce_recovery_queue WHERE id=:'old'", old=old)

    assert (history(), pending()) == ("unknown", "1")
    output("docker", "exec", container, "touch", "/tmp/watch-missing-" + old)
    sql("UPDATE commerce_attempts SET created_at=now()-interval '3 minutes',checked_at='epoch' WHERE id=:'old'", old=old)
    workers()
    result = (history(), pending())
    assert result == ("failed", "0"), result
    assert charges(old) == []
    assert sum(e["action"] == "missing" for e in bank_events(old)) >= 2


output(*role, "grant", data=email)
try:
    configure_club(author)
    expect(200, "delegation/connect", dict(fingerprint=sha256(token.encode()).hexdigest()), author)
    _, visitor = account()
    check_delivery(author, visitor)
    check_tariff(author, visitor)
    checks.append("Курс без опубликованного урока и неизвестная группа не дошли до банка. Обе команды смены тарифа закрыли старую ссылку.")
    buyer_email, buyer = account()
    half = plan(6, 47000, 2)
    expect(403, path, half, buyer)
    assert agent(half) == {"id": half["id"]}
    assert agent(half) == {"id": half["id"]}
    expect(409, path, dict(half, amount=40000), author)
    verify_missing_group(half)
    alternative = plan(12, 48000, None)
    agent(alternative)
    _, interrupted = account()
    opened = str(uuid4())
    call("orders", interrupted, dict(id=opened, offer=half["id"]))
    date = call("offers/" + half["id"], interrupted)["offers"][0]["nextDate"]
    consent = dict(mode="recurring-card", offer=half["id"], amount=47000, nextDate=date)
    form = agree(interrupted,dict(order=opened, connection="tbank", consent=consent))
    attempt, ref = call("attempts", interrupted, form)["url"].split("/")[-2:]
    call("subscription/cancel", interrupted, dict(id=attempt))
    expect(409, "commerce/club-presentation", dict(order=opened), interrupted)
    # The consent is over, so the same request is refused. The order goes on as one payment.
    expect(409, "commerce/attempts", form, interrupted)
    with urlopen(Request(web + "/orders/" + opened, headers={"Cookie": interrupted})) as page:
        assert "data-resume data-once" in page.read().decode()
    blocked_checkout(interrupted, alternative, "У тебя уже есть неоплаченный заказ клуба")
    for _ in range(2):
        assert notify(dict(attempt=attempt, reference=ref, amount=47000, connection="tbank"), RebillId=ref) == (200, "OK")
    assert call("subscription", interrupted)["state"] == "cancelled"
    assert sum(o["payments"] for o in call("orders", interrupted)) == 1
    assert call("offers/" + alternative["id"], interrupted)["offers"][0]["methods"] == ["tbank"]
    checks.append("После отмены до завершения оплаты банк получил одну попытку, позднее подтверждение не включило продление.")
    parent = checkout(buyer, half, 47000, alternative)
    checks.append("До оплаты и привязки карты видна причина блокировки нового тарифа. Исходный заказ можно продолжить.")
    checks.append("Два подтверждения одной оплаты за полгода. Следующий платёж 470 ₽.")
    replacement = plan(6, 48000, None)
    agent(replacement)
    account_id = expect(200, "support", dict(action="students", query=buyer_email), author)[1]["students"][0]["accountId"]
    card = expect(200, "support", dict(action="student", accountId=account_id), author)[1]
    versions = {row["id"]: row["summary"] for row in card["offers"]}
    assert "Продажи остановлены" in versions[half["id"]]
    assert "Продажи остановлены" not in versions[replacement["id"]]
    assert call("subscription", buyer)["amount"] == 47000
    assert call("subscription", buyer)["discounted_remaining"] == 1
    renewal = renew(parent, 47000)
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'r'", r=renewal) == "1"
    assert call("subscription", buyer)["amount"] == 65000
    renew(parent, 65000)
    checks.append("После двух платежей по 470 ₽ банк списал 650 ₽ один раз, несмотря на новую цену в каталоге.")
    change = dict(plan(6, 52000, 1), notify=True)
    expect(200, path, change, author)
    unblocked = call("subscription", buyer)
    submitted = agreed_change(buyer, parent, change["id"], unblocked["next_due"])
    # A worker reserved an unsent order, then a different entitlement moved its date.
    sql("""WITH reservation AS (
        INSERT INTO commerce_orders (id,account_id,email,offer_id,title,amount,currency,parts)
        SELECT gen_random_uuid(),o.account_id,o.email,o.offer_id,o.title,s.amount,o.currency,o.parts
        FROM commerce_club_consents s JOIN commerce_attempts a ON a.id=s.parent_attempt
        JOIN commerce_orders o ON o.id=a.order_id WHERE s.parent_attempt=:'p' RETURNING id
    ), attempt AS (
        INSERT INTO commerce_attempts(order_id,connection,method,terminal)
        SELECT id,'tbank','card-renewal','synthetic36' FROM reservation RETURNING id
    ) INSERT INTO commerce_club_renewals(parent_attempt,due,attempt_id,stage)
      SELECT parent_attempt,next_due,attempt.id,'created'
      FROM commerce_club_consents CROSS JOIN attempt WHERE parent_attempt=:'p'""", p=parent)
    for stage in ["created", "initializing", "charging", "deferred"]:
        sql("UPDATE commerce_club_renewals SET stage=:'stage' WHERE parent_attempt=:'p' AND stage<>'closed'", stage=stage, p=parent)
        blocked = call("subscription", buyer)
        assert not blocked.get("proposal"), stage
        expect(409, "commerce/subscription/accept", submitted, buyer)
        assert sql("""SELECT s.amount,s.current_tariff IS NULL,
           (SELECT count(*) FROM commerce_club_agreements a WHERE a.parent_attempt=s.parent_attempt)
           FROM commerce_club_consents s WHERE s.parent_attempt=:'p'""", p=parent) == "65000|t|0", stage
    old_due = sql("""UPDATE commerce_club_renewals SET due=now(),stage='charging'
      WHERE parent_attempt=:'p' AND stage='deferred' RETURNING due""", p=parent)
    sql("UPDATE commerce_club_consents SET next_due=:'due'::timestamptz+interval '7 days' WHERE parent_attempt=:'p'", p=parent, due=old_due)
    assert not call("subscription", buyer).get("proposal")
    sql("UPDATE commerce_club_renewals SET stage='deferred' WHERE parent_attempt=:'p' AND stage='charging'", p=parent)
    before = call("subscription", buyer)
    assert before["amount"] == 65000 and before["proposal"] == change
    with urlopen(Request(web + "/club", headers={"Cookie": buyer})) as page:
        assert "Принять новые условия" in page.read().decode()
    acceptance = agreed_change(buyer,parent,change["id"],before["next_due"])
    expect(409, "commerce/subscription/accept", acceptance, author)
    expect(409, "commerce/subscription/accept", dict(acceptance, due="2001-01-01T00:00:00.000Z"), buyer)
    for _ in range(2):
        call("subscription/accept", buyer, acceptance)
    assert sql("SELECT count(*) FROM commerce_tariff_notices WHERE parent_attempt=:'p' AND notified_at<=accepted_at", p=parent) == "1"
    assert call("subscription", buyer)["amount"] == 52000
    expiry = call_club(buyer)["expires"]
    renewal = renew(parent, 52000, old_due)
    verify_superseded(parent, old_due, buyer)
    checks.append("Две сверки с банком подтвердили отсутствие прежнего заказа. В его журнале нет списаний, в истории нет неопределённости, очередь очищена.")
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'r'", r=renewal) == "1"
    checks.append("После переноса даты на неделю, согласия на 520 ₽ и возврата исходной даты банк списал 520 ₽ один раз. Старый заказ на 650 ₽ остался неоплаченным.")
    assert call_club(buyer)["expires"] > expiry
    assert call("subscription", buyer)["amount"] == 65000
    checks.append("Участник получил предложение в кабинете и подтвердил новый график. Льготная цена действовала один раз.")
    checks.append("Во время подготовки платежа смена цены недоступна. После переноса даты прежняя отложенная попытка не блокирует согласие.")
    year = plan(12, 48000, None)
    agent(year)
    expiry = call_club(buyer)["expires"]
    with urlopen(Request(web + "/offers/" + year["id"], headers={"Cookie": buyer})) as page:
        html = page.read().decode()
        assert "Сначала отключи прежнее автопродление" in html and "data-offer=" not in html
    if "--browser" in sys.argv:
        from club_tariff_browser import publish_and_accept
        publish_and_accept(author, buyer, lambda: call("subscription", buyer), change)
        checks.append("Владелец опубликовал тариф в кабинете. Покупатель подтвердил условия на экране телефона.")
    else:
        call("subscription/cancel", buyer, dict(id=parent))
    assert call_club(buyer)["expires"] == expiry
    assert call("subscription", buyer)["state"] == "cancelled"
    checkout(buyer, year, 48000)
    assert call_club(buyer)["expires"] > expiry
    checks.append("При переходе на год покупатель отключил прежнее продление и сохранил оплату за предыдущий срок.")
    for months in [1, 6, 12]:
        single = dict(plan(months, 34500, 1), recurring=False)
        agent(single)
        quote = call("offers/" + single["id"], buyer)["offers"][0]
        assert "test" in quote["methods"] and "nextDate" not in quote
        order = str(uuid4())
        call("orders", buyer, dict(id=order, offer=single["id"]))
        payment = start_payment(buyer, order, 34500, "test")
        if months == 1:
            assert call("subscription", buyer)["state"] == "active"
        for _ in range(2):
            assert notify(payment) == (200, "OK")
        assert call("subscription", buyer)["state"] == "prepaid"
        assert call_club(buyer)["expires"] == quote["clubExpiry"]
        assert sql("SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a'", a=payment["attempt"]) == "0"
    checks.append("Три срока оплачены разово без нового согласия. Подтверждённая предоплата остановила продление.")
    _, annual = account()
    expect(404, "commerce/offers/" + year["id"], session=annual)
    year = plan(12, 48000, None)
    agent(year)
    yearly = checkout(annual, year, 48000)
    original_expiry = call_club(annual)["expires"]
    paid = renew(yearly, 48000)
    assert call("subscription", annual)["amount"] == 48000
    ref = sql("SELECT external_id FROM commerce_payments WHERE attempt_id=:'r'", r=paid)
    refund = dict(action="refund", connection="tbank", external_id=ref)
    assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    assert call("subscription", annual)["state"] == "refunded"
    assert call_club(annual)["expires"] == original_expiry
    checks.append("После возврата годового продления первый оплаченный год остался доступен.")
    for amount in [41002, 41004]:
        _, member = account()
        monthly = plan(1, amount, None)
        agent(monthly)
        subscription = checkout(member, monthly, amount)
        initial = call_club(member)["expires"]
        if amount == 41004:
            once = dict(plan(6, 35500, 1), recurring=False)
            agent(once)
            earlier = str(uuid4())
            call("orders", member, dict(id=earlier, offer=once["id"]))
        payment = renew(subscription, amount, paid=False)
        workers()
        if amount == 41002:
            assert call("subscription", member)["state"] == "declined"
        else:
            assert call("subscription", member)["reconciling"]
            blocked_checkout(member, once, "Уточняем результат списания в банке", earlier)
            call("subscription/cancel", member, dict(id=subscription))
            assert call("subscription", member)["state"] == "cancelled"
            blocked_checkout(member, once, "Уточняем результат списания в банке")
            blocked_checkout(member, year, "Уточняем результат списания в банке")
            checks.append("После отмены продления витрина и заказ ждут сверки уже отправленного списания.")
        assert call_club(member)["expires"] == initial
        assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=subscription) == "1"
    checks.append("После отказа и отмены при задержке банк не получил повторного запроса. Оплаченный срок сохранился.")
    verify_authorizing(year)
    verify_due_prepayment(year)
    verify_unsettled_prepayment(year)
    expect(200, "delegation/revoke", {}, author)
    agent(plan(1, 45000, 1), 401)
finally:
    output(*role, "revoke", data=email)

report = Path(".evidence") / ("stand-" + revision) / "club-tariffs.json"
report.parent.mkdir(parents=True, exist_ok=True)
report.write_text(json.dumps(dict(revision=revision, result="passed", provider="controlled", checks=checks,
    limitations="Только синтетические данные и управляемые ответы банка. Внешний терминал и касса не проверялись."), ensure_ascii=False, indent=2))
entry = Path(".evidence/feature-checks/117.json")
entry.parent.mkdir(parents=True, exist_ok=True)
history = json.loads(entry.read_text()) if entry.exists() else {"evidence": []}
history["evidence"].append(dict(revision=revision, date=datetime.now(timezone.utc).date().isoformat(),
    result="passed", provider="controlled", actual=" ".join(checks), reference=report.name))
entry.write_text(json.dumps(history, ensure_ascii=False, indent=2))
print("PASS", revision, *checks, sep="\n")
