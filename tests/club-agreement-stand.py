"""Checkout evidence and payment-method refusal on a disposable synthetic bank."""

from uuid import uuid4
from cabinet_fixture import account, expect, output, sql
from controlled_evidence import report_passed
from support_bank_fixture import container, setup, notify
from club_card_refusal import protections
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


def tariff(months, recurring=False, **fields):
    body = dict(id=uid(), months=months, recurring=recurring, amount=53000, notify=False, **fields)
    return call("tariffs", author, body)["id"]


def order(who, offer, code=200):
    key = uid()
    call("orders", who, dict(id=key, offer=offer), code)
    return key


def attempt(who, body, code=200):
    return call("attempts", who, body, code)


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
    assert call("club-terms", author, edition()) == {"edition": 1}
    call("club-terms", author, edition(1, offer="Правка"), 409)
    assert call("club-terms/1", buyer) == edition()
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
    attempt(buyer, dict(payload, consent=dict(consent, nextDate="2080-08-01")), 409)
    call("club-terms", author, edition(2))
    attempt(buyer, payload, 409)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'k'", k=key) == "0"
    newer = show(buyer, offer=offer)
    assert newer["statement"] == "Оплачивая, принимаю оферту клуба"
    payload["clubAgreement"] = agreement(newer)
    result = attempt(buyer, payload)
    assert attempt(buyer, payload) == result
    aid, ref = result["url"].split("/")[-2:]
    proof = call("orders/" + key + "/club-agreement", buyer)
    assert proof["shownAt"] <= proof["actedAt"] and proof["paidAt"] is None
    assert proof["presentation"] == newer and proof["consent"] == consent
    call("orders/" + key + "/club-agreement", other, code=404)
    call("club-terms", author, edition(3, offer="Новые условия."))
    attempt(buyer, payload, 409)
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
        "Без документа и при подмене суммы, даты, действия или редакции отказ до банка. Позднее подтверждение сохранило прежний договор."
    )
    return aid, key


def one_time():
    for months in (6, 12, None):
        _, who = account()
        offer = tariff(months)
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
        payment = dict(attempt=aid, reference=ref, amount=53000, connection="tbank")
        assert notify(payment) == (200, "OK")
        record = call("orders/" + first + "/club-agreement", who)
        assert record["paidAt"] and record["consent"] is None
        assert record["presentation"] == proof
        assert (
            sql("SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a'", a=aid)
            == "0"
        )
    checks.append(
        "Два разовых срока и бессрочная покупка. Один договор и один платёж, без сохранения карты. Чужой заказ и повторное использование показа отклонены."
    )


output(*role, "grant", data=email)
try:
    parent, key = check_documents()
    one_time()
    protections(author, checks)
    report_passed(159, "club-agreement.json", checks)
finally:
    output(*role, "revoke", data=email)
