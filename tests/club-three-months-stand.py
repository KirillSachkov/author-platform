"""Three months in the club: published by an agent, bought, renewed, taken off sale and sold by a link.

What every term does alike is in club-tariffs-stand.py, club-sale-stand.py and personal-links-stand.py.
The author works through MCP, buyers through the public checkout with the synthetic bank."""

import asyncio
import json
from uuid import uuid4

from author_parity import request
from author_tls import connect, installation_server
from cabinet_fixture import account, expect, sql
from club_restoration import renewals, settled
from club_terms_fixture import agree, edition
from controlled_evidence import report_passed
from personal_links_fixture import author, authorship, call, order, page, register
from support_bank_fixture import attempt, notify, wait

checks = []
first, regular = 21000, 29900


def three(offers):
    return {o["id"] for o in offers if any(p.get("months") == 3 for p in o["parts"])}


def catalogue(known, buyer=None):
    return call(200, "commerce/offers" + known, session=buyer)["offers"]


def quote(buyer, offer):
    return call(200, f"commerce/offers/{offer}?enrollment=1&plans=3", session=buyer)["offers"][0]


def lasts(purchase, since="p.paid_at"):
    """The right is given for exactly three months of the calendar."""
    found = sql(
        f"""SELECT r.expires_at={since}+interval '3 months' FROM access_purchase_rights r
            JOIN access_club_periods p USING(purchase_id) WHERE r.purchase_id=:'o' AND r.kind='club' AND p.months=3""",
        o=purchase,
    )
    return found == "t"


def previous_release_sells(offer):
    return sql("SELECT commerce_tariff_available(id,parts) FROM commerce_offers WHERE id=:'o'", o=offer) == "t"


async def published(seller):
    """Off after the release. Nothing is sold until the switch, the tariff and the conditions agree."""

    async def ask(action, **fields):
        return await request(seller, "sales", action, **fields)

    default = "SELECT column_default FROM information_schema.columns WHERE table_name='commerce_club_sales' AND column_name='quarter'"
    assert sql(default) == "false"
    settings = await ask("setClubSales", plan=dict(await ask("clubSales"), quarter=False))
    assert settings["quarter"] is False
    assert "quarter" not in call(200, "commerce/club-sales", session=author)
    tariff = dict(
        id=str(uuid4()), months=3, amount=first, recurring=True, withPrepayment=True, notify=False,
        discount=dict(regularAmount=regular, periods=1),
    )
    assert await ask("tariff", tariff=tariff) == dict(id=tariff["id"])
    assert not three((await ask("offers"))["offers"]) and not three(catalogue("?plans=3"))
    settings = await ask("setClubSales", plan=dict(settings, quarter=True))
    assert settings["quarter"] is True
    # A client that has never heard of the switch does not turn it off.
    old = {k: v for k, v in settings.items() if k != "quarter"}
    assert call(200, "commerce/club-sales", old, author) == dict(old, revision=old["revision"] + 1)
    assert (await ask("clubSales"))["quarter"] is True

    offers = [o for o in (await ask("offers"))["offers"] if o["id"] in three(catalogue("?plans=3"))]
    assert [o["methods"] for o in offers] == [[], []], "The published conditions do not cover three months"
    number = before["edition"] + 1
    assert await ask("setClubTerms", document=edition(number)) == dict(edition=number)
    offers = {o["parts"][0]["recurring"]: o for o in (await ask("offers"))["offers"] if o["id"] in three([o])}
    assert offers[True]["id"] == tariff["id"] and offers[True]["amount"] == first
    assert offers[False]["amount"] == regular and offers[False]["methods"]
    for known in ("", "?plans=2"):
        assert not three(catalogue(known))
        call(404, f"commerce/offers/{tariff['id']}{known}")
    assert not any(previous_release_sells(o["id"]) for o in offers.values())
    checks.append(
        "Агент опубликовал тариф на 3 месяца двумя способами. До включения срока и до условий с ним он не продаётся."
    )
    return offers[False]["id"], tariff["id"]


async def earlier_client(srv, seller, link, purchase):
    """The build installed before this release decodes terms strictly."""
    calls = lambda tool, action, **fields: request(seller, tool, action, **fields)
    refused = dict(error="client_update_required")
    assert (await calls("sales", "clubTerms"))["document"]["edition"] == before["edition"] + 1
    assert (await calls("support", "read", id=purchase))["order"]["id"] == purchase
    srv.mode = "earlier"
    assert "quarter" not in await calls("sales", "clubSales")
    assert not three((await calls("sales", "offers"))["offers"])
    assert link not in [item["id"] for item in (await calls("sales", "personalLinks"))["links"]]
    await calls("sales", "clubTerms", **refused)
    await calls("support", "read", id=purchase, **refused)
    srv.mode = "normal"
    assert link in [item["id"] for item in (await calls("sales", "personalLinks"))["links"]]
    checks.append("Прежний клиент агента получает только известные ему сроки, вместо остального – отказ с причиной.")


def bought_once(offer):
    _, buyer = account()
    shown = quote(buyer, offer)
    assert not {"nextDate", "nextAmount"} & shown.keys()
    assert "3 месяца" in page("/offers/" + offer, buyer)[1]
    payment = attempt(buyer, order(buyer, offer), regular, "test")
    for _ in range(2):
        assert notify(payment) == (200, "OK")
    assert lasts(payment["order"])
    club = expect(200, "courses/club", session=buyer)[1]
    assert club["expires"][:10] == shown["clubExpiry"][:10]
    assert sql("SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a'", a=payment["attempt"]) == "0"
    checks.append("Разовая оплата дала ровно 3 месяца без согласия на списания.")
    return payment["order"]


def subscribed(offer):
    _, buyer = account()
    shown = quote(buyer, offer)
    assert shown["nextAmount"] == regular and shown["nextDate"] == shown["clubExpiry"][:10]
    assert "каждые 3 месяца" in page("/offers/" + offer, buyer)[1]
    key = order(buyer, offer)
    consent = dict(mode="recurring-card", offer=offer, amount=regular, nextDate=shown["nextDate"])
    body = agree(buyer, dict(order=key, connection="tbank", consent=consent))
    call(409, "commerce/attempts", dict(body, consent=dict(consent, nextDate="2099-01-01")), buyer)
    parent, reference = call(200, "commerce/attempts", body, buyer)["url"].split("/")[-2:]
    payment = dict(attempt=parent, reference=reference, amount=first, connection="tbank")
    assert notify(payment, RebillId=reference) == (200, "OK")
    settled(parent)
    own = call(200, "commerce/subscription", session=buyer)
    assert (own["state"], own["months"], own["amount"]) == ("active", 3, regular)
    assert lasts(key) and own["next_due"][:10] == shown["nextDate"]
    assert "каждые 3 месяца" in page("/club", buyer)[1]
    return buyer, key, parent


def renewed(buyer, purchase, parent):
    """Three months later the bank is asked once for the agreed sum and the club goes on for three more."""
    sql(
        """BEGIN;
        UPDATE access_club_periods SET paid_at=paid_at-interval '3 months' WHERE purchase_id=:'o';
        UPDATE access_purchase_rights SET expires_at=now()-interval '1 minute' WHERE purchase_id=:'o' AND kind='club';
        UPDATE commerce_club_consents SET next_due=now()-interval '1 minute' WHERE parent_attempt=:'p';
        COMMIT;""",
        o=purchase,
        p=parent,
    )

    def charging():
        renewals()
        return sql(
            """SELECT a.id,a.order_id FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id
               WHERE r.parent_attempt=:'p' AND a.external_id IS NOT NULL AND r.stage='charging'""",
            p=parent,
        )

    renewal, key = wait(charging).split("|")
    settled(renewal)
    assert sql("SELECT amount FROM commerce_payments WHERE attempt_id=:'a'", a=renewal) == str(regular)
    assert lasts(key, "greatest(p.paid_at,p.included_until)")
    own = call(200, "commerce/subscription", session=buyer)
    club = expect(200, "courses/club", session=buyer)[1]
    assert own["state"] == "active" and own["next_due"] == club["expires"]
    # Nothing more is due until then.
    renewals()
    assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent) == "1"


async def withdrawn(seller, once, monthly):
    """The switch stops new payments. What is agreed goes on."""
    buyer, purchase, parent = subscribed(monthly)
    _, late = account()
    draft = order(late, once)
    body = agree(late, dict(order=draft, connection="test"))
    settings = await request(seller, "sales", "clubSales")
    settings = await request(seller, "sales", "setClubSales", plan=dict(settings, quarter=False))
    assert settings["quarter"] is False and not three(catalogue("?plans=3"))
    call(409, "commerce/attempts", body, late)
    order(late, once, 404)
    (paused,) = call(200, "commerce/orders?plans=3", session=late)
    assert paused["saleClosed"] and not paused["methods"]
    renewed(buyer, purchase, parent)
    checks.append(
        "Сумма и дата следующего списания показаны до согласия. После снятия срока с продажи новая оплата закрыта, а подписка один раз продлилась ещё на 3 месяца."
    )


async def sold_by_link(seller):
    """A personal link needs no switch."""
    command = dict(id=str(uuid4()), product=dict(kind="club", months=3, recurring=False), amount=first)
    link = await request(seller, "sales", "createPersonalLink", link=command)
    assert link["title"] == "Клуб на 3 месяца"
    _, buyer = account()
    assert "3 месяца" in page("/offers/" + link["id"], buyer)[1]
    payment = attempt(buyer, order(buyer, link["id"]), first, "test")
    assert notify(payment) == (200, "OK")
    assert lasts(payment["order"])
    checks.append("По личной ссылке срок куплен при выключенном переключателе.")
    return link["id"], payment["order"]


async def scenario(srv):
    register(srv, seller=["read", "sales", "publish", "support", "payments"])
    async with connect(srv, "seller") as seller:
        once, monthly = await published(seller)
        bought_once(once)
        await withdrawn(seller, once, monthly)
        link, purchase = await sold_by_link(seller)
        await earlier_client(srv, seller, link, purchase)


with authorship():
    # The conditions an author could have published before: every term but the new one.
    current = call(200, "commerce/club-terms", session=author)
    before = edition(current["edition"] + 1 if current else 1)
    before["plans"] = [plan for plan in before["plans"] if plan["months"] != 3]
    call(200, "commerce/club-terms", before, author)
    enrollment = call(200, "commerce/club-enrollment", session=author)
    call(200, "commerce/club-enrollment", dict(mode="open", revision=enrollment["revision"], window=None), author)
    with installation_server() as srv:
        asyncio.run(scenario(srv))

report_passed(272, "club-three-months.json", checks)
