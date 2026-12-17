"""Never leave two valid bank forms or a reminder after a lifetime switch."""

from concurrent.futures import ThreadPoolExecutor
from urllib.request import Request, urlopen
from cabinet_fixture import account, api, expect, sql, web
from support_bank_fixture import attempt, notify


def check_locked(buyer, order):
    rows = expect(200, "commerce/orders?plans=2&enrollment=1", session=buyer)[1]
    row = next(row for row in rows if row["id"] == order)
    assert row["editLocked"] and row["methods"]
    with urlopen(Request(web + "/orders/" + order, headers={"Cookie": buyer}), timeout=10) as page:
        html = page.read().decode()
        assert "Изменить заказ" not in html and f'data-order="{order}"' in html
    return row


def check_pending_form(order, half, lifetime):
    _, buyer = account()
    prior = order(buyer, half)
    paid = attempt(buyer, prior, 28300, "test")
    assert notify(paid) == (200, "OK")
    assert (
        sql("SELECT count(*) FROM commerce_eligible_club_reminders WHERE order_id=:'o'", o=prior)
        == "1"
    )

    forms = [order(buyer, lifetime) for _ in range(2)]

    def start(identifier):
        code, _, result = api("commerce/attempts", dict(order=identifier, connection="test"), buyer)
        return code, result, identifier

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = sorted(pool.map(start, forms), key=lambda r: r[0])
    assert [first[0], second[0]] == [200, 409], [first[0], second[0]]
    assert start(first[2]) == first
    assert check_locked(buyer, first[2])["methods"] == ["test"]
    assert start(second[2])[0] == 409, "second form after Init"
    expect(409, "commerce/attempts", dict(order=first[2], connection="tbank"), buyer)
    assert (
        sql(
            "SELECT count(*) FROM commerce_attempts WHERE order_id IN (:'a',:'b')",
            a=forms[0],
            b=forms[1],
        )
        == "1"
    )
    order(buyer, lifetime, 409)
    order(buyer, half, 409)
    catalog = expect(200, "commerce/offers?plans=2&enrollment=1", session=buyer)[1]
    stale = next(o for o in catalog["offers"] if o["id"] == lifetime)
    assert not stale["methods"] and stale["paymentOrder"] == first[2]
    aid, ref = first[1]["url"].split("/")[-2:]
    assert notify(dict(attempt=aid, reference=ref, amount=28300, connection="test")) == (200, "OK")
    assert (
        sql("SELECT count(*) FROM commerce_eligible_club_reminders WHERE order_id=:'o'", o=prior)
        == "0"
    )
    assert start(second[2])[0] == 409
    # A scheduled grant cannot be bought a second time either.
    sql(
        "UPDATE access_purchase_rights SET starts_at=now()+interval '1 day' WHERE purchase_id=:'id'",
        id=first[2],
    )
    plan = expect(200, "commerce/offers/" + lifetime + "?plans=2&enrollment=1", session=buyer)[1][
        "offers"
    ][0]
    assert not plan["methods"] and plan["renewalBlocked"] == "lifetime"
    order(buyer, lifetime, 409)
