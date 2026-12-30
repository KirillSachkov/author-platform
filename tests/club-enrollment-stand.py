"""Exercise enrollment against the owned PostgreSQL stand and the synthetic bank."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import secrets
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from club_terms_fixture import configure_club, agree
from cabinet_fixture import account, expect, output, sql, web
from controlled_evidence import report_passed
from support_bank_fixture import attempt, container, notify, setup
from club_enrollment_billing import verify_subscription

setup()
email, author = account()
_, student = account()
_, other = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
path = "commerce/club-enrollment"
waitlist = "commerce/club-waitlist"
token = secrets.token_urlsafe(32)
checks = []


def setting():
    return expect(200, path, session=author)[1]


def save(mode, window=None):
    command = dict(revision=setting()["revision"], mode=mode, window=window)
    return expect(200, path, command, author)[1]


def delegate(code, body=None):
    request = Request(
        web + "/api/v1/" + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Origin": web,
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
        },
    )
    try:
        response = urlopen(request, timeout=7)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (response.status, code)
        return json.load(response)


def quote(session=None):
    return expect(
        200, "commerce/offers/" + tariff + "?source=previous&enrollment=1", session=session
    )[1]["offers"][0]


def order(buyer, expected=200):
    oid = str(uuid4())
    expect(expected, "commerce/orders", dict(id=oid, offer=tariff), buyer)
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=oid) == (
        "1" if expected == 200 else "0"
    )
    return oid


def page(route, buyer):
    with urlopen(
        Request(web + route, headers={"Cookie": buyer} if buyer else {}), timeout=7
    ) as reply:
        return reply.read().decode()


def blocked(buyer, checkout, prepared=None):
    before = sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=checkout)
    payload = prepared or agree(buyer, dict(order=checkout, connection="test"))
    expect(409, "commerce/attempts", payload, buyer)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=checkout) == before


def bot_offer(tariff):
    script = """
        import { funnelMessage } from './dist/apps/telegram/delivery.js';
        const message = funnelMessage({text:'Клуб',chat:'10000001',offer:{id:process.argv[1],source:'previous'}});
        const link = JSON.parse(message.body).reply_markup.inline_keyboard[0][0];
        console.log(link.url);
    """
    href = output(
        "docker",
        "exec",
        "-e",
        "TELEGRAM_ACCOUNT_URL=" + web,
        container,
        "node",
        "--input-type=module",
        "-e",
        script,
        tariff,
    )
    assert href == web + "/offers/" + tariff + "?source=previous"
    return href[len(web) :]


def launch_locked(buyer, draft):
    # Same application and PostgreSQL. Only the child process lacks launch permission.
    oid = str(uuid4())
    script = """
        import {readFileSync} from "node:fs";
        import {coursesReady} from "./dist/apps/server/modules/catalogue/index.js";
        import {handleCommerce} from "./dist/apps/server/modules/commerce/index.js";
        const {cookie, offer, payment, id} = JSON.parse(readFileSync(0,'utf-8'));
        const request=(url,body)=>handleCommerce(new Request('http://localhost/api/v1/commerce/'+url,{
            headers:{cookie,'content-type':'application/json'},
            method:body?'POST':'GET', body:JSON.stringify(body)
        }), async()=>null,coursesReady);
        const listing=await (await request('offers/'+offer)).json();
        const order=await request('orders',{id,offer});
        const attempt=await request('attempts',payment);
        console.log(JSON.stringify([listing.offers[0].methods,order.status,attempt.status]));
    """
    result = output(
        "docker",
        "exec",
        "-i",
        "-e",
        "CLUB_SALES_AUTHORIZED=",
        container,
        "node",
        "--input-type=module",
        "-e",
        script,
        data=json.dumps(
            dict(
                cookie=buyer,
                offer=tariff,
                payment=agree(buyer, dict(order=draft, connection="test")),
                id=oid,
            )
        ),
    )
    assert json.loads(result) == [[], 409, 409]
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=oid) == "0"
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=draft) == "0"


def browser_check():
    from club_tariff_browser import tariff_browser

    with tariff_browser("club-149") as (browser, login, capture, proof):
        login(author, "/author/club#enrollment")
        browser("set", "viewport", "1366", "960")
        browser("check", '[name="schedule"]')
        browser("wait", "[data-window]:not([hidden])")
        browser("select", '[name="mode"]', "closed")
        browser("select", '[name="scheduledMode"]', "waitlist")
        for field, offset in [("startsAt", -1), ("endsAt", 1)]:
            # The native segmented date picker ignores ordinary text insertion.
            instant = (now + timedelta(days=offset)).strftime("%Y-%m-%dT%H:%M")
            browser(
                "eval",
                f"""(() => {{
              const input = document.querySelector('[name="{field}"]');
              input.value = "{instant}";
              input.dispatchEvent(new Event('input', {{bubbles:true}}));
              input.dispatchEvent(new Event('change', {{bubbles:true}}));
              if (!input.validity.valid || input.value !== "{instant}") throw Error('Invalid date');
            }})()""",
            )
        capture("enrollment-author")
        old = setting()["revision"]
        browser("click", "form[data-enrollment] button")
        browser(
            "wait",
            "--fn",
            f"document.querySelector('[data-enrollment]')?.dataset.enrollment === '{old + 1}'",
        )
        current = setting()
        assert current["mode"] == "closed" and current["effective"] == "waitlist"
        assert current["window"]["startsAt"] == terms_at(
            (now - timedelta(days=1)).replace(second=0, microsecond=0)
        ).replace("+00:00", "Z")
        browser("set", "viewport", "390", "844")
        login(student, direct)
        browser("wait", '[data-club-waitlist="join"]')
        browser("record", "start", str((proof / "enrollment.webm").resolve()))
        try:
            capture("enrollment-start")
            browser("click", "[data-club-waitlist] button")
            browser("wait", '[data-club-waitlist="leave"]')
            assert quote(student)["enrollment"]["waiting"]
            capture("enrollment-joined")
            browser("open", web + "/club")
            browser("wait", '[data-club-waitlist="leave"]')
            browser("click", "[data-club-waitlist] button")
            browser("wait", '[data-club-waitlist="join"]')
            assert not quote(student)["enrollment"]["waiting"]
            capture("enrollment-left")
            save("open")
            browser("open", web + direct)
            browser("wait", "form[data-offer]")
            browser(
                "eval",
                "document.querySelector('form[data-offer] button[type=submit]').scrollIntoView({block:'center'})",
            )
            browser("check", "[name=clubAcceptance]")
            capture("enrollment-offer")
            save("waitlist")
            browser("click", 'form[data-offer] button[type="submit"]')
            browser("wait", '[data-club-waitlist="join"]')
            assert "Мои покупки»" not in browser("get", "text", "body")
            capture("enrollment-stale")
        finally:
            browser("record", "stop")


def terms_at(at):
    return at.isoformat(timespec="milliseconds")


output(*role, "grant", data=email)
try:
    configure_club(author)
    expect(401, path)
    expect(403, path, session=student)
    expect(403, path, dict(mode="open", revision=0, window=None), student)
    expect(200, "delegation/connect", dict(fingerprint=sha256(token.encode()).hexdigest()), author)
    start = delegate(200)
    assert start == setting() and start["authorized"] is True
    change = dict(mode="open", revision=start["revision"], window=None)
    expect(400, path, dict(change, authorized=True), author)
    delegate(200, change)
    expect(409, path, change, author)
    expect(200, "delegation/revoke", {}, author)
    delegate(401)
    checks.append(
        "Доступ автора и подключения, отзыв, отказ ученику, отклонение устаревшей версии."
    )

    tariff = str(uuid4())
    price = 32000
    expect(
        200,
        "commerce/tariffs",
        dict(id=tariff, months=1, recurring=False, amount=price, notify=False),
        author,
    )
    direct = bot_offer(tariff)
    assert quote()["methods"] and quote(student)["methods"]
    pending = order(student)
    # Older clients parse each offer and order as a strict object.
    assert (
        "enrollment"
        not in expect(200, "commerce/offers/" + tariff, session=student)[1]["offers"][0]
    )
    assert "enrollment" not in expect(200, "commerce/orders", session=student)[1][0]
    payment = attempt(student, pending, price, "test")
    unpaid = order(other)
    launch_locked(other, unpaid)
    config = save("waitlist")
    assert config["effective"] == "waitlist"
    assert not quote()["methods"] and not quote(other)["methods"]
    legacy = expect(200, "commerce/offers", session=other)[1]
    assert set(legacy) == {"methods", "offers"}
    legacy_club = next(item for item in legacy["offers"] if item["id"] == tariff)
    assert "enrollment" not in legacy_club and not legacy_club["methods"]
    old_order = expect(200, "commerce/orders", session=other)[1][0]
    assert "enrollment" not in old_order and not old_order["methods"]
    paused = page(direct, other)
    assert "data-club-waitlist" in paused
    assert 'name="receiptContact"' not in paused and "data-offer=" not in paused
    assert "data-club-waitlist" in page("/club", other)
    paused_order = page("/orders/" + unpaid, other)
    assert 'name="method"' not in paused_order
    assert "Продолжить оплату" not in paused_order and "Лист ожидания" in paused_order
    assert "returnTo=" in page(direct, None)
    order(other, 409)
    blocked(other, unpaid)
    signup = dict(action="join", revision=config["revision"])
    expect(401, waitlist, signup)
    with ThreadPoolExecutor(2) as pool:
        joins = list(pool.map(lambda _: expect(200, waitlist, signup, other)[1], range(2)))
    assert joins == [{"waiting": True}] * 2
    assert setting()["waiting"] == config["waiting"] + 1
    assert quote(other)["enrollment"]["waiting"] and not quote(student)["enrollment"]["waiting"]
    assert "Выйти из листа" in page(direct, other)
    expect(200, waitlist, {"action": "leave"}, other)
    assert not quote(other)["enrollment"]["waiting"]
    expect(200, waitlist, signup, other)
    checks.append(
        "Одна запись при параллельной отправке, выход и повтор, текущий режим на старой ссылке, в клубе и неоплаченном заказе."
    )

    expect(200, waitlist, signup, student)
    student_id = expect(200, "account", session=student)[1]["accountId"]
    assert (
        sql("SELECT count(*) FROM commerce_club_waitlist WHERE account_id=:'id'", id=student_id)
        == "1"
    )
    assert (
        sql("SELECT count(*) FROM access_purchase_rights WHERE account_id=:'id'", id=student_id)
        == "0"
    )
    save("closed")
    expect(409, waitlist, signup, student)
    order(other, 409)
    blocked(other, unpaid)
    closed_order = page("/orders/" + unpaid, other)
    assert "Продолжить оплату" not in closed_order and "Набор закрыт" in closed_order
    assert "Набор закрыт" in page(direct, student)
    assert "data-offer=" not in page(direct, student)
    assert notify(payment) == (200, "OK")
    assert notify(payment) == (200, "OK")
    history = expect(200, "commerce/orders", session=student)[1]
    row = next(item for item in history if item["id"] == pending)
    assert row["issued"] and row["payments"] == 1
    assert (
        sql("SELECT count(*) FROM commerce_club_waitlist WHERE account_id=:'id'", id=student_id)
        == "0"
    )
    assert (
        sql(
            """SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'id'
               AND kind='club' AND revoked_at IS NULL""",
            id=pending,
        )
        == "1"
    )
    assert quote(student)["methods"]
    extension = order(student)
    attempt(student, extension, price, "test")
    still_open = agree(student, dict(order=extension, connection="test"))
    sql(
        "UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'",
        id=pending,
    )
    assert not quote(student)["methods"]
    order(student, 409)
    expect(409, "commerce/club-presentation", dict(order=extension), student)
    blocked(student, extension, still_open)
    checks.append(
        "Два поздних подтверждения дали один платёж и одно право. Активному доступно продление. После окончания действуют общие правила."
    )

    now = datetime.now(timezone.utc)

    def window(left, right):
        return dict(
            mode="open",
            startsAt=terms_at(now + timedelta(days=left)),
            endsAt=terms_at(now + timedelta(days=right)),
        )

    assert save("closed", window(1, 2))["effective"] == "closed"
    assert not quote(other)["methods"]
    assert save("closed", window(-1, 1))["effective"] == "open"
    assert quote(other)["methods"]
    launch_locked(other, unpaid)
    checks.append(
        "Без разрешения запуска даже внутри открытого окна нет способов оплаты, заказов и попыток."
    )
    assert save("closed", window(-2, -1))["effective"] == "closed"
    blocked(other, unpaid)
    assert save("waitlist")["effective"] == "waitlist"
    expect(409, waitlist, signup, student)
    assert "Набор в клуб" in page("/author/club", author)
    checks.append(
        "Будущее, действующее и завершённое окно, ручная отмена расписания, запрет устаревшей записи."
    )
    # An open form leads back to its order. The bank closes it, and the plan is on sale again.
    save("open")
    assert not quote(student)["methods"] and f'href="/orders/{extension}"' in page(direct, student)
    sql("UPDATE commerce_attempts SET status='failed' WHERE order_id=:'id'", id=extension)
    assert quote(student)["methods"] and "data-offer=" in page(direct, student)
    save("waitlist")
    if "--browser" in sys.argv:
        browser_check()
        checks.append(
            "Автор сохранил расписание в кабинете. Покупатель записался по кнопке бота и вышел из листа на странице клуба."
        )
    save("open")
    verify_subscription(author, save, page, bot_offer)
    checks.append(
        "Закрытие перед обращением к банку отменило попытку и согласие. Без разрешения запуска продление не создало списания."
    )
finally:
    output(*role, "revoke", data=email)

report_passed(149, "club-enrollment.json", checks)
