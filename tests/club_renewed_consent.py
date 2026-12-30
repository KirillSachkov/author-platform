"""A new consent after a refusal starts its own renewal. Everything unclear keeps the refusal."""

from random import randrange
from uuid import uuid4

from cabinet_fixture import account, expect, output, sql
from club_card_refusal import charges, commerce, container, prepared, use_bank
from club_restoration import settled
from club_terms_fixture import agreement, show
from stand_lock import hold_lock
from support_bank_fixture import notify
from identity_fixture import web
from urllib.request import Request, urlopen

AMOUNT = 45300
WARNING = "Новое согласие разрешит их только для этой подписки"


def page(who, path):
    with urlopen(Request(web + path, headers={"Cookie": who}), timeout=10) as response:
        return response.read().decode()


def refused(parent):
    return sql(
        "SELECT state||'|'||(commerce_refused_at(s) IS NOT NULL) FROM commerce_club_consents s WHERE parent_attempt=:'p'",
        p=parent,
    )


def renewed(author, checks):
    offer = str(uuid4())
    commerce(
        "tariffs", author, dict(id=offer, months=1, recurring=True, amount=AMOUNT, notify=False)
    )

    # A refusal of a card outlives the test, so every run brings cards of its own.
    unnamed, reused, last = (str(randrange(10**9, 10**10)) for _ in range(3))

    def order(who):
        key = str(uuid4())
        commerce("orders", who, dict(id=key, offer=offer))
        return key

    def accept(who, key, view=None, code=200):
        view = view or show(who, order=key)
        consent = dict(
            mode="recurring-card",
            offer=offer,
            amount=AMOUNT,
            nextDate=view["calendar"]["nextDate"],
        )
        body = dict(order=key, connection="tbank", consent=consent, clubAgreement=agreement(view))
        reply = commerce("attempts", who, body, code)
        return reply["url"].split("/")[-2:] if code == 200 else reply

    def pay(aid, ref, card, status="CONFIRMED", rebill=None):
        fields = dict(RebillId=rebill or ref, Success=True)
        if card:
            fields.update(CardId=card, Pan="400000******4321")
        assert notify(
            dict(attempt=aid, reference=ref, amount=AMOUNT, connection="tbank"), status, **fields
        ) == (200, "OK")

    def refuse(who, parent):
        assert commerce("subscription/refuse", who, dict(id=parent))["prohibited"]

    def row(who, key):
        return next(
            o for o in commerce("orders?plans=3&enrollment=1&agreements=1", who) if o["id"] == key
        )

    def payments(key):
        return sql(
            "SELECT count(*) FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id WHERE a.order_id=:'o'",
            o=key,
        )

    # The card is refused on an order that was never paid, so the bank has not named the card.
    _, who = account()
    key = order(who)
    first, old_ref = accept(who, key)
    assert WARNING not in page(who, "/orders/" + key)
    refuse(who, first)
    assert row(who, key)["formState"] == "once"
    assert commerce(f"orders/{key}/close-form?plans=3", who, {}) == {"state": "failed"}
    assert WARNING in page(who, "/orders/" + key)
    view = show(who, order=key)
    assert view["refusedAt"]
    second, ref = accept(who, key, view)
    # The bank says nothing about the card either. Both notices come, some of them twice.
    pay(second, ref, None, "AUTHORIZED")
    pay(second, ref, None)
    pay(second, ref, None)
    pay(second, ref, unnamed)
    late = dict(attempt=first, reference=old_ref, amount=AMOUNT, connection="tbank")
    assert notify(late, "CANCELED") == (200, "OK")
    assert notify(late, "REJECTED", Success=False, ErrorCode="1051") == (200, "OK")
    settled(second)
    assert (refused(first), refused(second)) == ("cancelled|true", "active|false")
    assert payments(key) == "1"
    assert row(who, key)["clubControls"]["bindings"] == [
        dict(parent=second, last4="4321", prohibited=False)
    ]
    text = page(who, "/orders/" + key)
    assert "Автопродление включено" in text and "Карта отвязана" in text
    assert text.count("data-refuse-charges=") == 1 and "Сохранённая карта отвязана" not in text
    child = prepared(second)
    use_bank("await r.dispatchCharge(terminal,bank.chargeRenewal)")
    assert charges(child) == 1
    checks.append("Согласие после отвязки у неоплаченного заказа включило и списало продление.")

    # The card of a paid subscription is refused, and the same card pays for a new one.
    _, who = account()
    paid = order(who)
    first, ref = accept(who, paid)
    pay(first, ref, reused)
    assert refused(first) == "active|false"
    refuse(who, first)
    assert "Автопродление выключено: карта отвязана" in page(who, "/orders/" + paid)
    # The buyer refuses once more while the terms are open. They tell of the first refusal only.
    stale_order = order(who)
    stale = show(who, order=stale_order)
    refuse(who, first)
    assert stale["refusedAt"] and accept(who, stale_order, stale, 409) == {"termsChanged": True}
    fresh = show(who, order=stale_order)
    # The same moment: a refusal is being written while the buyer agrees.
    with hold_lock("DO $$ BEGIN PERFORM pg_advisory_xact_lock(159,2); END $$"):
        assert accept(who, stale_order, fresh, 409) == {"termsChanged": True}
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=stale_order) == "0"
    second, ref = accept(who, stale_order, fresh)
    pay(second, ref, reused)
    pay(second, ref, reused)
    assert (refused(first), refused(second)) == ("cancelled|true", "active|false")
    assert "отвязана. Автопродление этой подписки выключено" in page(who, "/orders/" + paid)
    # A refusal repeated for the old binding follows the new consent and stops it.
    refuse(who, first)
    assert refused(second) == "cancelled|true"
    pay(second, ref, reused)
    assert refused(second) == "cancelled|true" and payments(stale_order) == "1"
    checks.append("Та же карта снова продлевается, повторный отказ останавливает и новую подписку.")

    # The refusal comes while the new form is open. The form still opens, and the card decides:
    # the refused one is not charged again, another one keeps its own consent.
    for card, state in ((reused, "cancelled|true"), (last, "active|false")):
        key = order(who)
        third, ref = accept(who, key)
        refuse(who, first)
        assert row(who, key)["formState"] == "agreed"
        resumed = commerce("attempts", who, dict(order=key, connection="tbank", resume=True))
        assert resumed["url"].split("/")[-2:] == [third, ref]
        pay(third, ref, card)
        assert refused(third) == state and row(who, key)["issued"]
        text = page(who, "/orders/" + key)
        assert ("Автопродление выключено: карта отвязана" in text) == (card == reused)
        assert text.count("отвязана. Автопродление этой подписки") == (card == reused)
    refuse(who, third)
    # The refused card was never named: any card may be it, so the open form changes at once.
    _, unsure = account()
    key = order(unsure)
    unpaid, _ = accept(unsure, key)
    refuse(unsure, unpaid)
    assert commerce(f"orders/{key}/close-form?plans=3", unsure, {}) == {"state": "failed"}
    again, ref = accept(unsure, key)
    refuse(unsure, unpaid)
    assert refused(again).startswith("cancelled") and row(unsure, key)["formState"] == "once"
    pay(again, ref, unnamed)
    assert refused(again) == "cancelled|true" and payments(key) == "1"
    text = page(unsure, "/orders/" + key)
    assert "Автопродление выключено: карта отвязана" in text
    assert text.count("отвязана. Автопродление этой подписки") == 1
    checks.append("Отказ при открытой форме банка не даёт списывать с отвязанной карты.")

    # A consent covers the binding of its own payment and never the refused one.
    fourth_order = order(who)
    fourth, ref = accept(who, fourth_order)
    pay(
        fourth,
        ref,
        last,
        rebill=sql(
            "SELECT rebill_id FROM commerce_club_consents WHERE parent_attempt=:'p'", p=third
        ),
    )
    assert refused(fourth) == "cancelled|true"

    # Another account was not told that this card is refused. Its next terms say so.
    _, stranger = account()
    key = order(stranger)
    view = show(stranger, order=key)
    assert "refusedAt" not in view
    aid, ref = accept(stranger, key, view)
    pay(aid, ref, last)
    assert refused(aid) == "cancelled|true"
    assert "Автопродление выключено: карта отвязана" in page(stranger, "/orders/" + key)
    again = order(stranger)
    view = show(stranger, order=again)
    assert view["refusedAt"]
    aid, ref = accept(stranger, again, view)
    pay(aid, ref, last)
    assert refused(aid) == "active|false"
    checks.append(
        "Прежняя привязка и карта, о запрете которой не сказано, без нового согласия не списываются."
    )
