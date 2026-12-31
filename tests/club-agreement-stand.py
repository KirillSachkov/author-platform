"""Checkout evidence and payment-method refusal on a disposable synthetic bank."""

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from urllib.request import Request, urlopen
from club_agreement_browser import early_offer, checkout
from cabinet_fixture import account, api, expect, output, sql, web
from controlled_evidence import report_passed
from support_bank_fixture import container, setup, notify
from club_card_refusal import protections
from club_renewed_consent import renewed
from club_renewal_notices import reminders
from club_alerts import purchase_recipient, telegram_alerts, independent_delivery
from club_restoration import settled as reconcile_attempt
from club_terms_fixture import edition, show, acknowledge, agreement

setup()
email, author = account()
_, buyer = account()
_, other = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
checks = []


def uid():
    return str(uuid4())


def call(path, session, body=None, code=200):
    return expect(code, "commerce/" + path, body, session)[1]


def tariff(months, recurring=False, amount=53000, **fields):
    body = dict(id=uid(), months=months, recurring=recurring, amount=amount, notify=False, **fields)
    return call("tariffs", author, body)["id"]


def order(who, offer, code=200):
    key = uid()
    call("orders", who, dict(id=key, offer=offer), code)
    return key


def attempt(who, body, code=200):
    return call("attempts", who, body, code)


def opened(path, who):
    with urlopen(Request(web + path, headers={"Cookie": who}), timeout=10) as response:
        return response.read().decode()


def order_page(key, who):
    return opened("/orders/" + key, who)


def midnight():
    # Keep the UTC charge date fixed while crossing the membership date in Moscow.
    # This bank fixture owns the disposable database, including its access clock.
    _, waiting = account()
    _, pending = account()
    plan = tariff(6, amount=53100)
    first, second = order(waiting, plan), order(pending, plan)
    original = sql("SELECT pg_get_functiondef('access_term_now()'::regprocedure)")

    def clock(instant):
        sql(
            "CREATE OR REPLACE FUNCTION access_term_now() RETURNS timestamptz "
            "LANGUAGE sql STABLE AS 'SELECT TIMESTAMPTZ ''" + instant + "'''"
        )

    def checkout_data(who, key):
        seen = show(who, order=key)
        assert seen["expires"] == "2032-01-31T20:59:59.000Z"
        return dict(order=key, connection="tbank", clubAgreement=agreement(seen))

    try:
        clock("2031-07-31 20:59:59+00")
        old = checkout_data(waiting, first)
        assert attempt(pending, checkout_data(pending, second))["url"]
        clock("2031-07-31 21:00:00+00")
        assert attempt(waiting, old, 409) == {"termsChanged": True}
        assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=first) == "0"
        assert show(waiting, order=first)["expires"] == "2032-01-31T21:00:00.000Z"
        call("club-presentation", pending, dict(order=second), 409)
    finally:
        sql(original)


def check_documents():
    enrollment = call("club-enrollment", author)
    call("club-enrollment", author, dict(revision=enrollment["revision"], mode="open", window=None))
    settings = call("club-sales", author)
    call("club-sales", author, {**settings, "lifetime": True})
    offer = tariff(1, True, discount=dict(regularAmount=71000, periods=3))
    assert call("offers/" + offer, buyer)["offers"][0]["methods"] == []
    order(buyer, offer, 409)
    call("club-terms", buyer, edition(), 403)
    call("club-terms", author, edition(1, acceptance="payment"), 400)
    call("club-terms", author, edition(1, offer=" "), 400)
    call("club-terms", author, edition(2), 409)
    assert call("club-terms", author, edition()) == {"edition": 1}
    call("club-terms", author, edition(1, offer="Правка"), 409)
    assert call("club-terms/1", buyer) == edition()
    if "--browser" in sys.argv:
        early_offer(author, offer)
    key = order(buyer, offer)
    view = show(buyer, order=key, seen=False)
    assert view["document"] == edition()
    assert view["statement"] == "Принимаю оферту клуба"
    assert view["calendar"]["nextAmount"] == 53000 and view["calendar"]["regularFrom"]
    consent = dict(
        mode="recurring-card", offer=offer, amount=53000, nextDate=view["calendar"]["nextDate"]
    )
    proof = agreement(view)
    payload = dict(order=key, connection="tbank", consent=consent, clubAgreement=proof)
    attempt(buyer, payload, 409)
    acknowledge(other, view, 409)
    acknowledge(buyer, dict(view, digest="b" * 64), 409)
    acknowledge(buyer, view)
    acknowledge(buyer, view)
    call("club-presentation", other, dict(order=key), 409)
    attempt(buyer, dict(order=key, connection="tbank", consent=consent), 409)
    attempt(buyer, dict(order=key, connection="tbank", clubAgreement=proof), 409)
    for change in (dict(edition=2), dict(amount=1), dict(digest="a" * 64), dict(action="pay")):
        attempt(buyer, dict(payload, clubAgreement={**proof, **change}), 409)
    for changed in (dict(nextDate="2080-08-01"), dict(amount=1)):
        stale = dict(payload, consent={**consent, **changed})
        assert attempt(buyer, stale, 409) == {"termsChanged": True}
    call("club-terms", author, edition(2))
    attempt(buyer, payload, 409)
    # There is no bank form to come back to, and this request never opens one.
    resume = dict(order=key, connection="tbank", resume=True)
    assert attempt(buyer, resume, 409) == {"termsChanged": True}
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'k'", k=key) == "0"
    newer = show(buyer, offer=offer)
    assert newer["statement"] == "Оплачивая, принимаю оферту клуба"
    payload["clubAgreement"] = agreement(newer)
    result = attempt(buyer, payload)
    assert attempt(buyer, payload) == result
    assert attempt(buyer, resume) == result
    attempt(other, resume, 409)
    attempt(buyer, dict(resume, consent=consent), 400)
    attempt(buyer, dict(resume, clubAgreement=payload["clubAgreement"]), 400)
    aid, ref = result["url"].split("/")[-2:]
    proof = call("orders/" + key + "/club-agreement", buyer)
    assert proof["shownAt"] <= proof["actedAt"] and proof["paidAt"] is None
    assert proof["presentation"] == newer and proof["consent"] == consent
    call("orders/" + key + "/club-agreement", other, code=404)
    waiting = order_page(key, buyer)
    assert f'data-order="{key}" data-resume' in waiting and "Продолжить оплату" in waiting
    assert "data-once" not in waiting
    for part in ('type="checkbox"', "Заказ " + key, "data-order-agreement", "data-refuse-charges"):
        assert part not in waiting, part

    # A form opened by the previous release says the same terms in other words, and it goes on.
    def recorded(path, value):
        sql(
            """UPDATE commerce_club_presentations
            SET snapshot=jsonb_set(snapshot,:'path'::text[],:'value'::jsonb) WHERE id=:'p'""",
            path=path,
            value=json.dumps(value),
            p=newer["id"],
        )

    recorded("{permission}", "Прежние слова о том же разрешении.")
    assert call("club-presentation", buyer, dict(order=key))["permission"] == newer["permission"]
    assert attempt(buyer, resume) == result and attempt(buyer, payload) == result
    recorded("{calendar,nextAmount}", 1)
    call("club-presentation", buyer, dict(order=key), 409)
    recorded("{calendar,nextAmount}", newer["calendar"]["nextAmount"])
    recorded("{permission}", newer["permission"])
    sql(
        "UPDATE commerce_club_consents SET agreed_date=agreed_date-1 WHERE parent_attempt=:'a'",
        a=aid,
    )
    call("club-presentation", buyer, dict(order=key), 409)
    # The page says it first: this payment starts no charges.
    assert attempt(buyer, resume, 409) == {"termsChanged": True}
    assert "data-resume data-once" in order_page(key, buyer)
    sql(
        "UPDATE commerce_club_consents SET agreed_date=agreed_date+1 WHERE parent_attempt=:'a'",
        a=aid,
    )
    sql(
        "UPDATE commerce_attempts SET terminal=terminal||'x' WHERE id=:'a'",
        a=aid,
    )
    call("club-presentation", buyer, dict(order=key), 409)
    assert 'data-order="' not in order_page(key, buyer)
    assert attempt(buyer, payload, 409) == {"termsChanged": True}
    sql(
        "UPDATE commerce_attempts SET terminal=left(terminal,-1) WHERE id=:'a'",
        a=aid,
    )
    assert attempt(buyer, payload) == result
    call("club-terms", author, edition(3, offer="Новые условия."))
    attempt(buyer, payload, 409)
    assert attempt(buyer, resume, 409) == {"termsChanged": True}
    changed = order_page(key, buyer)
    assert 'data-order="' not in changed and 'data-payment-order="' in changed
    assert "/club-terms/" not in changed
    assert "Условия изменились" in changed
    call("club-presentation", buyer, dict(order=key), 409)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'k'", k=key) == "1"
    payment = dict(attempt=aid, reference=ref, amount=53000, connection="tbank")
    for _ in range(2):
        assert notify(payment, RebillId=ref, CardId="12345678", Pan="400000******4321") == (
            200,
            "OK",
        )
    settled = call("orders/" + key + "/club-agreement", buyer)
    assert settled["paidAt"] and settled["paidAt"] >= proof["actedAt"]
    assert settled == dict(proof, paidAt=settled["paidAt"])
    assert call("club-terms/1", buyer) == edition()
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'k'", k=aid) == "1"
    checks.append(
        "Подмена условий и оплата без оферты отклонены до банка. Позднее подтверждение сохранило договор."
    )
    return aid, key


def change_price(parent, order_id):
    original = call("orders/" + order_id + "/club-agreement", buyer)
    change = dict(
        id=uid(),
        months=1,
        recurring=True,
        notify=True,
        amount=54000,
        discount=dict(regularAmount=71000, periods=2),
    )
    call("tariffs", author, change)
    before = call("subscription", buyer)
    assert before["proposal"] == change and before["id"] == parent
    target = dict(id=parent, offer=change["id"], due=before["next_due"])
    presentation = dict(parent=parent, offer=change["id"], due=before["next_due"])
    call("subscription/accept", buyer, target, 409)

    def accept(seen):
        doc = show(buyer, **presentation, seen=seen)
        assert doc["change"] == dict(parent=parent, due=target["due"])
        assert doc["calendar"]["nextAmount"] == 54000 and doc["calendar"]["regularFrom"]
        assert doc["statement"] == "Принимаю новый график и оферту клуба"
        consent = dict(
            mode="recurring-card", offer=change["id"], amount=54000, nextDate=target["due"][:10]
        )
        return doc, dict(**target, clubAgreement=agreement(doc), consent=consent)

    doc, payload = accept(False)
    call("subscription/accept", buyer, payload, 409)
    acknowledge(buyer, doc)
    call("subscription/accept", other, payload, 409)
    call(
        "subscription/accept",
        buyer,
        {**payload, "clubAgreement": dict(payload["clubAgreement"], action="pay")},
        409,
    )
    call(
        "subscription/accept",
        buyer,
        {**payload, "consent": dict(payload["consent"], amount=1)},
        409,
    )
    call("club-terms", author, edition(4))
    call("subscription/accept", buyer, payload, 409)
    assert call("subscription", buyer) == before
    doc, payload = accept(True)
    for _ in range(2):
        assert call("subscription/accept", buyer, payload) == dict(ok=True)
    call(
        "subscription/accept",
        buyer,
        {**payload, "clubAgreement": dict(payload["clubAgreement"], digest="f" * 64)},
        409,
    )
    assert call("orders/" + order_id + "/club-agreement", buyer) == original
    after = call("subscription", buyer)
    assert after["amount"] == 54000 and after["discounted_remaining"] == 2
    assert (
        sql(
            "SELECT count(*) FROM commerce_club_agreements WHERE parent_attempt=:'p' AND proposal=:'o'",
            p=parent,
            o=change["id"],
        )
        == "1"
    )
    assert (
        sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent)
        == "0"
    )
    checks.append(
        "При смене графика проверены показ, обе отметки, сумма, дата, редакция и владелец."
    )


def one_time():
    for months in (6, 12, None):
        _, who = account()
        offer = tariff(months)
        if months is None:
            for session in ("", who):
                page = opened("/offers/" + offer, session)
                summary = page.split('aria-label="Заказ">', 1)[1].split("</aside>", 1)[0]
                if session:
                    assert page.index(summary) < page.index('name="receiptContact"')
                else:
                    assert page.index('id="code-form"') < page.index(summary)
                assert "Клуб навсегда" in summary and "Разовая оплата." in summary
                assert ">Условия клуба</a>" in summary and page.count("Разовая оплата.") == 1
        proof = show(who, offer=offer)
        assert bool(proof["expires"]) == (months is not None)
        assert proof["calendar"] is None and proof["permission"] is None
        first = order(who, offer)
        second = order(who, offer)
        _, stranger = account()
        alien = order(stranger, offer)
        payload = dict(order=first, connection="tbank", clubAgreement=agreement(proof))
        attempt(stranger, dict(payload, order=alien), 409)
        attempt(
            who,
            dict(payload, consent=dict(mode="monthly-card", amount=53000, nextDate="2080-08-01")),
            409,
        )
        started = attempt(who, payload)
        assert attempt(who, payload) == started
        attempt(who, dict(payload, order=second), 409)
        aid, ref = started["url"].split("/")[-2:]
        if months == 6:
            sql("UPDATE commerce_attempts SET terminal=terminal||'x' WHERE id=:'a'", a=aid)
            call("club-presentation", who, dict(order=first), 409)
            assert 'data-order="' not in order_page(first, who)
            assert attempt(who, payload, 409) == {"termsChanged": True}
            sql("UPDATE commerce_attempts SET terminal=left(terminal,-1) WHERE id=:'a'", a=aid)
            assert attempt(who, payload) == started
        payment = dict(attempt=aid, reference=ref, amount=53000, connection="tbank")
        assert notify(payment) == (200, "OK")
        record = call("orders/" + first + "/club-agreement", who)
        assert record["paidAt"] and record["consent"] is None
        assert record["presentation"] == proof
        assert (
            sql("SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a'", a=aid)
            == "0"
        )
    # A payment URL can predate the first agreement migration. There is no
    # authority to attach a replacement version to that pending bank form.
    offer = tariff(6, amount=41008)
    oid = order(stranger, offer)
    old = attempt(
        stranger,
        dict(order=oid, connection="tbank", clubAgreement=agreement(show(stranger, order=oid))),
    )
    sql("DELETE FROM commerce_club_agreements WHERE attempt_id=:'a'", a=old["url"].split("/")[-2])
    page = order_page(oid, stranger)
    assert 'data-order="' not in page and "Условия изменились" in page
    assert "data-order-agreement" not in page
    original, ref = old["url"].split("/")[-2:]
    payment = dict(attempt=original, reference=ref, amount=41008, connection="tbank")
    assert notify(payment, "REJECTED") == (200, "OK")
    reconcile_attempt(original)
    # The declined form is gone. A new payment needs a new consent.
    attempt(stranger, dict(order=oid, connection="tbank", resume=True), 409)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=oid) == "1"
    retry = attempt(
        stranger,
        dict(order=oid, connection="tbank", clubAgreement=agreement(show(stranger, order=oid))),
    )
    assert retry["url"] != old["url"]
    assert call("orders/" + oid + "/club-agreement", stranger)["paidAt"] is None
    assert notify(payment) == (200, "OK")
    call("orders/" + oid + "/club-agreement", stranger, code=404)
    assert "data-order-agreement" not in order_page(oid, stranger)
    assert (
        sql("SELECT attempt_id FROM commerce_payments WHERE attempt_id=:'id'", id=original)
        == original
    )
    # The transaction that began first may acquire the order lock second.
    # Its earlier timestamp cannot move the purchase to the newer agreement.
    second, ref2 = retry["url"].split("/")[-2:]
    assert notify(dict(payment, attempt=second, reference=ref2)) == (200, "OK")
    sql(
        """UPDATE commerce_payments SET confirmed_at=confirmed_at-interval '1 minute'
           WHERE attempt_id=:'id'""",
        id=second,
    )
    assert (
        sql(
            """SELECT count(*) FROM commerce_payments
           WHERE attempt_id IN (:'one',:'two')""",
            one=original,
            two=second,
        )
        == "2"
    )
    call("orders/" + oid + "/club-agreement", stranger, code=404)
    assert "data-order-agreement" not in order_page(oid, stranger)
    checks.append("Вторая оплата с ранней меткой не поменяла договор.")
    checks.append("Разовые покупки – без карты.")


def abandoned():
    """A form left at the bank goes on from the cabinet. No second payment, no charges turned off come back."""
    offer, another = tariff(1, True, amount=47100), tariff(6, amount=47200)

    def begin():
        _, who = account()
        key = order(who, offer)
        view = show(who, order=key)
        consent = dict(
            mode="recurring-card", offer=offer, amount=47100, nextDate=view["calendar"]["nextDate"]
        )
        body = dict(order=key, connection="tbank", consent=consent, clubAgreement=agreement(view))
        return who, key, body, attempt(who, body)["url"]

    def row(who, key):
        rows = call("orders?plans=3&enrollment=1", who)
        return next(item for item in rows if item["id"] == key)

    def tries(key):
        return sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=key)

    def bank_says(aid, state):
        output("docker", "exec", container, "sh", "-c", f"echo {state} > /tmp/state-{aid}")
        reconcile_attempt(aid)

    # The charges are turned off before the payment.
    who, key, body, url = begin()
    aid, ref = url.split("/")[-2:]
    call("subscription/cancel", who, dict(id=aid))
    left = row(who, key)
    assert (left["state"], left["formOpen"], left["formState"]) == ("awaiting", "tbank", "once")
    assert "renewalBlocked" not in left and "paymentOrder" not in left
    page = order_page(key, who)
    assert "data-resume data-once" in page and "автопродление не включится" in page
    resume = dict(order=key, connection="tbank", resume=True)
    assert attempt(who, resume, 409) == {"termsChanged": True}
    attempt(who, {**{k: body[k] for k in ("order", "connection")}, "payOnce": True}, 400)
    with ThreadPoolExecutor(max_workers=4) as pool:
        urls = list(pool.map(lambda _: attempt(who, dict(resume, payOnce=True))["url"], range(4)))
    assert set(urls) == {url} and tries(key) == "1"
    # Every other plan leads to this order and opens no second form.
    for plan in (offer, another):
        blocked = call("offers/" + plan + "?plans=3&enrollment=1", who)["offers"][0]
        assert (blocked["renewalBlocked"], blocked["paymentOrder"]) == ("pending", key), blocked
        assert not blocked["methods"]
    second = order(who, another)
    attempt(who, dict(order=second, connection="tbank"), 409)
    assert tries(second) == "0"
    # A declined card leaves the same form open.
    # It does so after the bank began to check that card too.
    sql("UPDATE commerce_attempts SET status='authorized' WHERE id=:'a'", a=aid)
    assert row(who, key)["state"] == "unknown"
    bank_says(aid, "AUTH_FAIL")
    assert row(who, key)["state"] == "awaiting"
    assert attempt(who, dict(resume, payOnce=True))["url"] == url
    output("docker", "exec", container, "rm", "/tmp/state-" + aid)
    payment = dict(attempt=aid, reference=ref, amount=47100, connection="tbank")
    for _ in range(2):
        assert notify(payment, RebillId=ref, CardId="12345678", Pan="400000******4321") == (200, "OK")
    assert row(who, key)["issued"] and call("subscription", who)["state"] == "cancelled"
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'", a=aid) == "1"
    attempt(who, dict(resume, payOnce=True), 409)

    # The buyer is back on another day: the date of the next charge has moved.
    who, key, _, url = begin()
    aid, ref = url.split("/")[-2:]
    sql("UPDATE commerce_club_consents SET agreed_date=agreed_date-1 WHERE parent_attempt=:'a'", a=aid)
    assert row(who, key)["formState"] == "once"
    resume = dict(order=key, connection="tbank", resume=True, payOnce=True)
    assert attempt(who, resume)["url"] == url
    assert call("subscription", who)["state"] == "cancelled"
    # The bank closes the form by its time. The order says so and takes a new payment.
    bank_says(aid, "DEADLINE_EXPIRED")
    over = row(who, key)
    assert over["state"] == "failed" and over["expired"] and "formOpen" not in over
    assert "Время на оплату вышло" in order_page(key, who)
    attempt(who, resume, 409)
    view = show(who, order=key)
    consent = dict(
        mode="recurring-card", offer=offer, amount=47100, nextDate=view["calendar"]["nextDate"]
    )
    fresh = attempt(
        who, dict(order=key, connection="tbank", consent=consent, clubAgreement=agreement(view))
    )["url"]
    assert fresh != url and row(who, key)["formState"] == "agreed"
    aid, ref = fresh.split("/")[-2:]
    payment = dict(attempt=aid, reference=ref, amount=47100, connection="tbank")
    assert notify(payment, RebillId=ref, CardId="12345678", Pan="400000******4321") == (200, "OK")
    assert call("subscription", who)["state"] == "active"
    # A plan paid once has no consent. Its own form still takes the only payment for it.
    _, who = account()
    first, twin = order(who, another), order(who, another)

    def once(key, code=200):
        proof = agreement(show(who, order=key))
        return attempt(who, dict(order=key, connection="tbank", clubAgreement=proof), code)

    assert once(first)["url"]
    once(twin, 409)
    assert tries(twin) == "0"
    same = call("offers/" + another + "?plans=3&enrollment=1", who)["offers"][0]
    assert (same["renewalBlocked"], same["paymentOrder"]) == ("pending", first)
    with urlopen(Request(web + "/offers/" + offer, headers={"Cookie": who}), timeout=10) as response:
        chosen = response.read().decode()
    assert "Уже начата оплата" in chosen and f'href="/orders/{first}"' in chosen
    assert 'data-offer="' in chosen
    # Two forms of one plan opened before that rule keep going, each by its own order.
    third = order(who, another)
    sql(
        """INSERT INTO commerce_attempts(order_id,connection,method,terminal,external_id,payment_url,status)
        SELECT :'o',connection,method,terminal,'9'||external_id,payment_url||'9',status FROM commerce_attempts WHERE order_id=:'f'""",
        o=third,
        f=first,
    )
    sql(
        """WITH shown AS (
          INSERT INTO commerce_club_presentations(id,account_id,order_id,edition,snapshot,basis,shown_at)
          SELECT n.id,p.account_id,:'o',p.edition,p.snapshot||jsonb_build_object('id',n.id),p.basis,p.shown_at
          FROM commerce_club_presentations p JOIN commerce_club_agreements g ON g.presentation_id=p.id
          JOIN commerce_attempts a ON a.id=g.attempt_id CROSS JOIN (SELECT gen_random_uuid() AS id) n
          WHERE a.order_id=:'f' RETURNING id)
        INSERT INTO commerce_club_agreements(presentation_id,attempt_id,action)
        SELECT shown.id,a.id,'accept' FROM shown CROSS JOIN commerce_attempts a WHERE a.order_id=:'o'""",
        o=third,
        f=first,
    )
    urls = []
    for key in (first, third):
        assert "renewalBlocked" not in row(who, key), row(who, key)
        urls.append(attempt(who, dict(order=key, connection="tbank", resume=True))["url"])
        assert urls[-1] == sql("SELECT payment_url FROM commerce_attempts WHERE order_id=:'o'", o=key)
    assert len(set(urls)) == 2
    checks.append("Одна форма, один платёж.")


def given_up():
    """The buyer gives up the unpaid form for a new agreement. The order never has two forms to pay."""
    offer = tariff(1, True, amount=47300)

    def begin(turn_off=True):
        _, who = account()
        key = order(who, offer)
        url = agree(who, key)
        aid, ref = url.split("/")[-2:]
        if turn_off:
            call("subscription/cancel", who, dict(id=aid))
        return who, key, url, aid, ref

    def agree(who, key, code=200):
        view = show(who, order=key)
        consent = dict(
            mode="recurring-card", offer=offer, amount=47300, nextDate=view["calendar"]["nextDate"]
        )
        body = dict(order=key, connection="tbank", consent=consent, clubAgreement=agreement(view))
        return attempt(who, body, code).get("url")

    def row(who, key):
        return next(o for o in call("orders?plans=3&enrollment=1", who) if o["id"] == key)

    def close(who, key, code=200):
        return call(f"orders/{key}/close-form?plans=3", who, {}, code)

    def flag(name, aid, text=""):
        output("docker", "exec", container, "sh", "-c", f"echo {text} > /tmp/{name}-{aid}")

    def cancels(aid):
        return output(
            "docker", "exec", container, "sh", "-c", f"grep -c cancel /tmp/renewal-{aid}.jsonl || true"
        ).strip()

    def facts(key):
        return sql(
            """SELECT count(*)||'|'||count(*) FILTER(WHERE commerce_needs_recheck(status,recheck_order))
            FROM commerce_attempts WHERE order_id=:'o'""",
            o=key,
        )

    # A form that goes on as agreed is not given up, and nobody closes the form of another person.
    who, key, url, aid, ref = begin(turn_off=False)
    assert row(who, key)["formState"] == "agreed" and "closable" not in row(who, key)
    close(who, key, 409)
    call("subscription/cancel", who, dict(id=aid))
    assert row(who, key)["closable"] and "Оформить с автопродлением" in order_page(key, who)
    _, stranger = account()
    close(stranger, key, 404)
    assert cancels(aid) == "0"
    # The bank does not answer: the old form is still the only one.
    flag("keep", aid)
    assert close(who, key) == {"state": "awaiting"}
    assert facts(key) == "1|1" and row(who, key)["formState"] == "once"
    output("docker", "exec", container, "rm", "/tmp/keep-" + aid)
    # Two tabs, two presses. The order is free once the bank has closed the form.
    path = f"commerce/orders/{key}/close-form?plans=3"
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(lambda _: api(path, {}, who)[0], range(2)))
    assert 200 in codes and set(codes) <= {200, 409}, codes
    assert cancels(aid) == "2" and facts(key) == "1|0"
    free = row(who, key)
    assert (free["state"], free["formEnd"]) == ("failed", "closed") and "expired" not in free
    # The bank reports the closed form afterwards. The order does not wait for it again.
    old = dict(attempt=aid, reference=ref, amount=47300, connection="tbank")
    assert notify(old, "CANCELED") == (200, "OK")
    assert row(who, key)["state"] == "failed"
    page = order_page(key, who)
    assert "Прежняя форма банка закрыта" in page and "Банк отклонил платёж" not in page
    attempt(who, dict(order=key, connection="tbank", resume=True, payOnce=True), 409)
    # Only the new agreement starts the renewal.
    assert call("subscription", who)["state"] == "cancelled"
    # Nothing has been paid, so the page of the subscription has none to show.
    assert "renewal-name" not in opened("/club", who)
    fresh = agree(who, key)
    assert "renewal-name" not in opened("/club", who)
    assert fresh != url and facts(key) == "2|1" and row(who, key)["formState"] == "agreed"
    close(who, key, 409)
    again, reference = fresh.split("/")[-2:]
    payment = dict(attempt=again, reference=reference, amount=47300, connection="tbank")
    bound = dict(RebillId=reference, CardId="12345678", Pan="400000******4321")
    assert notify(payment, **bound) == (200, "OK")
    assert row(who, key)["issued"] and call("subscription", who)["state"] == "active"
    assert "renewal-name" in opened("/club", who)
    close(who, key, 409)

    # The money is on its way or already paid: the form is left to the bank.
    for state, shown in (("AUTHORIZING", "unknown"), ("CONFIRMED", "issued")):
        who, key, url, aid, ref = begin()
        flag("state", aid, state)
        assert close(who, key) == {"state": shown}, (state, row(who, key))
        assert cancels(aid) == "0" and facts(key).startswith("1|")
        assert call("subscription", who)["state"] == "cancelled"
    # The card went through a moment before the request: the bank returns the money, at once or
    # after a while. The confirmation comes in any order and opens nothing.
    for state in ("REFUNDED", "REFUNDING"):
        who, key, url, aid, ref = begin()
        flag("late", aid, state)
        late = dict(attempt=aid, reference=ref, amount=47300, connection="tbank")
        assert close(who, key) == {"state": "failed" if state == "REFUNDED" else "unknown"}
        assert notify(late, RebillId=ref) == (200, "OK")
        if state == "REFUNDING":
            reconcile_attempt(aid)
            assert row(who, key)["state"] == "unknown" and not row(who, key)["paid"]
            flag("state", aid, "REFUNDED")
            reconcile_attempt(aid)
        back = row(who, key)
        assert (back["state"], back["formEnd"], facts(key)) == ("failed", "returned", "1|0"), back
        page = order_page(key, who)
        assert "Прошлый платёж банк вернул" in page and "Перейти к оплате" in page
        fresh = agree(who, key)
        assert notify(late, RebillId=ref) == (200, "OK")
        assert row(who, key)["formState"] == "agreed" and not row(who, key)["paid"]
        again, reference = fresh.split("/")[-2:]
        payment = dict(attempt=again, reference=reference, amount=47300, connection="tbank")
        assert notify(payment, RebillId=reference, CardId="12345678", Pan="400000******4321") == (200, "OK")
        assert row(who, key)["issued"] and call("subscription", who)["state"] == "active"
    # The bank did not close the form, and it was paid: the club opens once the bank repeats it.
    who, key, url, aid, ref = begin()
    flag("keep", aid)
    assert close(who, key) == {"state": "awaiting"}
    flag("state", aid, "CONFIRMED")
    assert notify(dict(attempt=aid, reference=ref, amount=47300, connection="tbank"), RebillId=ref) == (200, "OK")
    reconcile_attempt(aid)
    assert row(who, key)["issued"] and call("subscription", who)["state"] == "cancelled"
    # A card was refused on the form, and nothing else is on its way: it is closed as well.
    who, key, url, aid, ref = begin()
    flag("state", aid, "AUTH_FAIL")
    reconcile_attempt(aid)
    output("docker", "exec", container, "rm", "/tmp/state-" + aid)
    assert close(who, key) == {"state": "failed"} and cancels(aid) == "1"
    # The terms have changed since: the same way out.
    who, key, url, aid, ref = begin(turn_off=False)
    sql("DELETE FROM commerce_club_agreements WHERE attempt_id=:'a'", a=aid)
    assert row(who, key)["formState"] == "stale" and row(who, key)["closable"]
    assert close(who, key) == {"state": "failed"}
    assert call("subscription", who)["state"] == "cancelled"
    assert agree(who, key)
    # Nothing could be paid instead, so the form stays.
    who, key, url, aid, ref = begin()
    sql("UPDATE commerce_club_enrollment SET mode='closed'")
    try:
        assert "closable" not in row(who, key)
        close(who, key, 409)
    finally:
        sql("UPDATE commerce_club_enrollment SET mode='open'")
    assert cancels(aid) == "0"
    checks.append("Форма закрыта, согласие новое.")


output(*role, "grant", data=email)
try:
    parent, key = check_documents()
    change_price(parent, key)
    one_time()
    abandoned()
    given_up()
    midnight()
    protections(author, checks)
    renewed(author, checks)
    reminders(author, checks)
    purchase_recipient(author, checks)
    telegram_alerts(author, checks)
    independent_delivery(author, checks)
    if "--browser" in sys.argv:
        checkout(author, checks)
    report_passed(159, "club-agreement.json", checks)
finally:
    output(*role, "revoke", data=email)
