"""Exercise the individual club switches and lifetime orders against real PostgreSQL."""

from uuid import uuid4
from urllib.request import Request, urlopen

from club_terms_fixture import configure_club, agree
from cabinet_fixture import account, expect, output, sql, web
from controlled_evidence import report_passed
from club_pending import check_pending_form
from club_sales_browser import check_sales
from club_restoration import verify_restoration
from support_bank_fixture import attempt, container, notify, process_purchases, setup

setup()
email, author = account()
_, student = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
path = "commerce/club-sales?plans=3"
enrollment = "commerce/club-enrollment"
checks = []


def settings():
    return expect(200, path, session=author)[1]


def change(**updates):
    return expect(200, path, dict(settings(), **updates), author)[1]


def tariff(months, **updates):
    command = dict(id=str(uuid4()), months=months, amount=28300, recurring=False, notify=False)
    command.update(updates)
    assert expect(200, "commerce/tariffs", command, author)[1]["id"] == command["id"]
    return command["id"]


def available():
    return {o["id"] for o in expect(200, "commerce/offers?plans=2")[1]["offers"]}


def order(buyer, offer, status=200):
    oid = str(uuid4())
    expect(status, "commerce/orders", dict(id=oid, offer=offer), buyer)
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=oid) == (
        "1" if status == 200 else "0"
    )
    return oid


def delayed_lifetime(offer):
    _, buyer = account()
    first, duplicate = order(buyer, offer), order(buyer, offer)
    request = agree(buyer, dict(order=duplicate, connection="test"))
    payment = attempt(buyer, first, 28300, "test")
    sql("""UPDATE commerce_orders SET parts=parts||jsonb_build_object(
        'kind','community','title','Группа','days',NULL,'id',gen_random_uuid()) WHERE id=:'o'""",o=first)
    assert notify(payment)==(200, "OK")
    sql("""UPDATE commerce_orders SET parts=parts-(-1) WHERE id=:'o';
        UPDATE commerce_attempts SET recheck_order=false WHERE order_id=:'o'""",o=first)
    assert sql("SELECT NOT issued AND issue_after>now() FROM commerce_purchases WHERE order_id=:'o'",o=first)=="t"
    quote = expect(200, "commerce/offers/"+offer+"?plans=2", session=buyer)[1]["offers"][0]
    assert quote["paymentOrder"] == first and not quote["methods"]
    expect(409, "commerce/attempts", request, buyer)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=duplicate)=="0"
    sql("UPDATE commerce_purchases SET issue_after='-infinity' WHERE order_id=:'o'",o=first)
    process_purchases()
    assert sql("SELECT issued FROM commerce_purchases WHERE order_id=:'o'",o=first)=="t"


def in_club(buyer, offer):
    with urlopen(
        Request(web + "/offers/" + offer + "?source=previous", headers={"Cookie": buyer}),
        timeout=10,
    ) as response:
        assert response.url == web + "/club", response.url
        assert "data-offer=" not in response.read().decode()


def enrollment_mode(mode):
    rev = expect(200, enrollment, session=author)[1]["revision"]
    return expect(200, enrollment, dict(mode=mode, revision=rev, window=None), author)[1]


output(*role, "grant", data=email)
try:
    configure_club(author)
    expect(401, path)
    expect(403, path, session=student)
    old = settings()
    assert old == dict(revision=0, month=True, halfYear=True, year=True, lifetime=False, quarter=False)
    expect(403, path, old, student)
    expect(400, path, dict(old, monthly=False), author)
    enrollment_mode("open")
    month, half, year, lifetime = [tariff(m) for m in (1, 6, 12, None)]
    all_plans = {month, half, year, lifetime}
    assert available() & all_plans == {month, half, year}
    expect(404, "commerce/offers/" + lifetime + "?plans=2", session=student)
    order(student, lifetime, 404)
    draft = order(student, month)
    old_form = agree(student, dict(order=draft, connection="test"))
    current = change(month=False, lifetime=True)
    assert current == dict(old, month=False, lifetime=True, revision=1)
    expect(409, path, old, author)
    assert available() & all_plans == {half, year, lifetime}
    order(student, month, 404)
    expect(409, "commerce/attempts", old_form, student)
    paused = expect(200, "commerce/orders", session=student)[1][0]
    assert paused["saleClosed"] and not paused["methods"]
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=draft) == "0"
    change(halfYear=False, year=False)
    assert available() & all_plans == {lifetime}
    checks.append(
        "Четыре независимых переключателя. По умолчанию три месяца и бессрочная продажа выключены. Старый экран и сохранённый заказ не обходят выключение."
    )
    quote = expect(200, "commerce/offers/" + lifetime + "?plans=2", session=student)[1]["offers"][0]
    assert quote["methods"] and not {"nextDate", "nextAmount", "clubExpiry"}.intersection(quote)
    delayed_lifetime(lifetime)
    lifetime_order = order(student, lifetime)
    expect(
        409,
        "commerce/attempts",
        dict(
            **agree(student, dict(order=lifetime_order, connection="tbank")),
            consent=dict(
                mode="recurring-card", offer=lifetime, amount=28300, nextDate="2099-01-01"
            ),
        ),
        student,
    )
    payment = attempt(student, lifetime_order, 28300, "test")
    change(lifetime=False)
    for _ in range(2):
        assert notify(payment) == (200, "OK")
    assert (
        sql(
            """SELECT (SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'),
          (SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='club' AND expires_at IS NULL),
          (SELECT count(*) FROM access_club_periods WHERE purchase_id=:'o'),
          (SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a'),
          (SELECT count(*) FROM commerce_club_reminders WHERE order_id=:'o')""",
            a=payment["attempt"],
            o=lifetime_order,
        )
        == "1|1|0|0|0"
    )
    checks.append(
        "Два подтверждения после выключения предложения дали один платёж, одно бессрочное право и ни одного договора или продления."
    )
    for identifier in all_plans:
        in_club(student, identifier)
    change(month=True, halfYear=True, year=True, lifetime=True)
    for identifier in all_plans:
        in_club(student, identifier)
        order(student, identifier, 409)
    expect(409, "commerce/attempts", old_form, student)
    assert len(expect(200, "commerce/orders?plans=2", session=student)[1]) == 2
    for query in ("", "?enrollment=1"):
        legacy = expect(200, "commerce/offers" + query)[1]["offers"]
        assert lifetime not in {o["id"] for o in legacy}
        assert [o["id"] for o in expect(200, "commerce/orders" + query, session=student)[1]] == [
            draft
        ]
    assert (
        expect(200, "commerce/orders/" + lifetime_order + "/status", session=student)[1]["state"]
        == "issued"
    )
    checks.append(
        "Восемь прямых ссылок открыли клуб. Бессрочный участник не создал новый заказ или попытку со старого экрана."
    )
    previous = expect(200, "commerce/offers/" + half + "?enrollment=1", session=student)[1]
    assert previous["offers"][0]["renewalBlocked"] == "lifetime" and "openClub" not in previous
    check_pending_form(order, half, lifetime, author)
    checks.append(
        "Два заказа открыли одну форму. Пока банк не ответил, ручная бессрочная выдача остановлена. После оплаты напоминание о прежнем сроке снято."
    )
    check_sales(author, settings, change)
    verify_restoration(tariff, order, enrollment_mode, checks, author)
finally:
    output(*role, "revoke", data=email)

report_passed(150, "club-sale.json", checks)
