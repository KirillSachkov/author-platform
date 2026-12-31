"""Exercise checkout, contract history and the two independent ways to prohibit charges."""

import json
from uuid import uuid4
from cabinet_fixture import account, sql, web
from club_card_refusal import commerce, notification
from club_restoration import settled
from club_tariff_browser import tariff_browser
from club_terms_fixture import edition
from support_bank_fixture import notify, wait
from stand_browser import wait_for_layout


def on_screen(browser, selector):
    element = "document.querySelector(" + json.dumps(selector) + ")"
    browser("wait", selector)
    browser("eval", element + ".scrollIntoView({block:'center',behavior:'instant'})")
    browser(
        "wait",
        "--fn",
        "(()=>{const e="
        + element
        + ";const box=e.getBoundingClientRect();return e.contains(document.elementFromPoint(box.x+box.width/2, box.y+box.height/2));})()",
    )


def press(browser, selector):
    on_screen(browser, selector)
    browser("click", selector)


def check(browser, name):
    selector = f'input[name="{name}"]'
    on_screen(browser, selector)
    browser("check", selector)


def proof_visible(browser):
    identifier = json.loads(
        browser(
            "eval",
            "JSON.parse(document.querySelector('[data-club-proof]').dataset.clubProof).id",
        )
    )

    def visible():
        return (
            sql(
                "SELECT shown_at IS NOT NULL FROM commerce_club_presentations WHERE id=:'id'",
                id=identifier,
            )
            == "t"
        )

    return visible


def exposed_link(browser, *, covered):
    browser(
        "wait",
        "--fn",
        """(() => {
       const a = document.querySelector('a[href$="#offer"]');
       const r = a.getBoundingClientRect();
       const center = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
       return document.visibilityState === 'visible' && r.top > 0 && r.bottom < innerHeight && """
        + ("center?.id === 'cover-link'" if covered else "a.contains(center)")
        + ";})()",
    )


def guest_entry(browser, offer):
    def adjacent(first, second):
        wait_for_layout(browser)
        gap = json.loads(browser("eval", f"""
            document.querySelector('{second}').getBoundingClientRect().top -
            document.querySelector('{first}').getBoundingClientRect().bottom
        """))
        assert 0 < gap <= 24, (first, second, gap)
        visible = json.loads(browser("eval", "document.querySelector('.entry-here').innerText"))
        assert "или" not in visible.splitlines()

    for width in (390, 1280):
        browser("set", "viewport", str(width), "844")
        browser("open", web + "/offers/" + offer)
        browser("wait", "#telegram-login:enabled")
        adjacent("#telegram-login", "#email-login")
        press(browser, "#email-login")
        browser("wait", "#email:focus")
        adjacent("#email-form button[type=submit]", "#telegram-alternate:enabled")
        browser("press", "Tab")
        browser("wait", "#email-form button[type=submit]:focus")
        browser("press", "Tab")
        browser("wait", "#telegram-alternate:focus")


def early_offer(author, offer):
    _, who = account()
    with tariff_browser("terms-159-legacy") as (browser, login, capture, proof):
        guest_entry(browser, offer)
        # Short enough to leave the conditions of the compact form below the edge.
        browser("set", "viewport", "390", "200")
        login(who, "/offers/" + offer)
        browser("wait", "[data-club-proof]")
        browser(
            "wait",
            "--fn",
            "document.querySelector('[name=clubAcceptance]').getBoundingClientRect().top > innerHeight",
        )
        visible = proof_visible(browser)

        browser(
            "eval",
            "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
        )
        assert not visible(), "display recorded below the viewport"
        # A page transition can temporarily obscure a link. Removing it doesn't
        # change the intersection ratio, nor does the buyer need to scroll.
        browser(
            "eval",
            """(() => {
            const shield = document.createElement('div');
            shield.id = 'cover-link';
            shield.style.cssText = 'position:fixed;inset:0;background:white;z-index:2147483647';
            document.body.append(shield);
        })()""",
        )
        browser("set", "viewport", "390", "844")
        browser(
            "eval",
            """document.querySelector('a[href$="#offer"]').scrollIntoView({block:'center', behavior:'instant'})""",
        )
        exposed_link(browser, covered=True)
        assert not visible(), "display recorded behind another layer"
        browser("eval", "document.getElementById('cover-link').remove()")
        exposed_link(browser, covered=False)
        wait(visible)
        browser(
            "wait",
            "--fn",
            "document.querySelectorAll('.club-conditions input[type=checkbox]:not(:checked)').length===2",
        )
        on_screen(browser, "[name=clubAcceptance]")
        capture("terms-first-mobile")
        # The details open from inside the consent and must leave it empty.
        press(browser, "button[popovertarget=renewal-more]")
        browser("wait", "--fn", "document.querySelector('#renewal-more').matches(':popover-open')")
        capture("terms-details-mobile")
        browser("press", "Escape")
        browser(
            "wait",
            "--fn",
            """!document.querySelector('#renewal-more').matches(':popover-open') &&
               !document.querySelector('[name=consent]').checked &&
               document.activeElement.matches('[popovertarget=renewal-more]')""",
        )
        submit = "form[data-offer] button[type=submit]"
        press(browser, submit)
        browser("wait", "--text", "Подтверди принятие оферты клуба")
        # The message stands between its own field and the next one.
        browser(
            "wait",
            "--fn",
            """(() => {
                const top = s => document.querySelector(s).getBoundingClientRect().top;
                return document.activeElement.name === 'clubAcceptance' &&
                    top('[name=clubAcceptance]') < top('[data-error]') &&
                    top('[data-error]') < top('[name=consent]');
            })()""",
        )
        check(browser, "clubAcceptance")
        press(browser, submit)
        browser("wait", "--text", "Подтверди автопродление")
        assert commerce("orders", who) == []
        browser("open", web + "/club-terms/1#offer")
        browser("wait", "--text", edition()["offer"])
        capture("terms-first-text")
        login(author, "/club/preview/order?price=700")
        press(browser, "form[data-preview] button[type=submit]")
        browser("wait", "--text", "Подтверди принятие оферты клуба")
        check(browser, "clubAcceptance")
        check(browser, "consent")
        press(browser, "form[data-preview] button[type=submit]")
        browser("wait", "--text", "Ты в клубе")


def checkout(author, checks):
    _, who = account()
    offer = str(uuid4())
    commerce(
        "tariffs",
        author,
        dict(
            id=offer,
            months=6,
            recurring=True,
            notify=False,
            amount=54000,
            discount=dict(periods=2, regularAmount=71000),
        ),
    )
    with tariff_browser("terms-159-buyer") as (browser, login, capture, proof):
        login(who, "/offers/" + offer)
        browser("set", "viewport", "1440", "1000")
        browser("network", "route", "https://bank.example.test/**", "--body", '{"checkout":true}')
        browser(
            "wait",
            "--fn",
            "document.querySelectorAll('.club-conditions input[type=checkbox]:not(:checked)').length===1",
        )
        assert "Оплачивая, принимаю оферту клуба" in browser("get", "text", "[data-club-proof]")
        assert "clubAcceptance" not in browser("get", "html", "[data-club-proof]")
        on_screen(browser, "[name=consent]")
        capture("terms-new-desktop")
        # A simultaneous replacement must prevent Init and leave a new, empty confirmation.
        commerce("club-terms", author, edition(5))
        check(browser, "consent")
        press(browser, "form[data-offer] button[type=submit]")
        browser("wait", "--text", "Условия заказа обновились")
        browser(
            "wait",
            "--fn",
            "document.querySelector('input[name=consent]:not(:checked)') && !!document.querySelector('a[href=\"/club-terms/5#offer\"]')",
        )
        exposed_link(browser, covered=False)
        wait(proof_visible(browser))
        oid = commerce("orders", who)[0]["id"]
        assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=oid) == "0"
        browser("set", "viewport", "390", "844")
        on_screen(browser, "[name=consent]")
        capture("terms-updated-mobile")
        check(browser, "consent")
        press(browser, "form[data-order] button[type=submit]")
        browser(
            "wait",
            "--fn",
            "location.hostname==='bank.example.test'||document.querySelector('[data-error]:not([hidden])')",
        )
        url = browser("get", "url")
        assert url.startswith("https://bank.example.test/form/")
        aid, ref = url.split("/")[-2:]
        payment = dict(attempt=aid, reference=ref, amount=54000, connection="tbank")
        assert notify(payment, RebillId=ref, CardId="352001", Pan="400000******4321") == (200, "OK")
        settled(aid)
        commerce("club-terms", author, edition(6))
        record = commerce("orders/" + oid + "/club-agreement", who)
        assert record["presentation"]["document"] == edition(5) and record["action"] == "pay"
        assert record["shownAt"] <= record["actedAt"] <= record["paidAt"]
        browser("open", web + "/orders/" + oid)
        press(browser, ".order-details > summary")
        press(browser, "[data-order-agreement] summary")
        browser("wait", "--text", "Оплата подтверждена")
        on_screen(browser, "[data-order-agreement]")
        capture("terms-paid-mobile")
        assert browser("get", "count", "[data-request-refund]") == "0"
        assert "Запросить возврат" not in browser("get", "text", "body")
        assert "Для возврата напиши на" in browser("get", "text", "[data-order-agreement]")
        assert (
            browser("get", "attr", '[data-order-agreement] a[href^="mailto:"]', "href")
            == "mailto:" + edition(5)["support"]
        )
        assert commerce("subscription", who)["state"] == "active"
        browser("open", web + "/club")
        on_screen(browser, 'a[href="/club/renewal"]')
        browser("record", "start", str((proof / "terms-refusal.webm").resolve()), "--fps", "10")
        try:
            press(browser, 'a[href="/club/renewal"]')
            browser("wait", "--text", "Карта останется привязанной")
            press(browser, "[data-stop-renewal]")
            browser("wait", "--text", "Отключено, списаний не будет")
            assert not commerce("subscription", who)["prohibited"]
            press(browser, 'a[href="/club/resume"]')
            browser("wait", "[data-resumption] button:enabled")
            assert browser("get", "count", "[name=agreed]:checked") == "0"
            assert "4321" in browser("get", "text", "[data-resumption]")
            capture("resume-mobile")
            browser("set", "viewport", "1280", "900")
            capture("resume-desktop")
            check(browser, "agreed")
            press(browser, "[data-resumption] button")
            browser("wait", 'a[href="/club/renewal"]')
            browser("reload")
            assert commerce("subscription", who)["state"] == "active"
            browser("set", "viewport", "390", "844")
            press(browser, 'a[href="/club/renewal"]')
            press(browser, "[data-stop-renewal]")
            browser("wait", "--text", "Отключено, списаний не будет")
            press(browser, 'a[href="/club/card"]')
            browser("wait", 'a[href="/club/unlink"]')
            press(browser, 'a[href="/club/unlink"]')
            on_screen(browser, "[data-refuse-charges]")
            capture("terms-refuse-mobile")
            press(browser, "[data-refuse-charges]")
            browser("wait", "--text", "отвязана")
            assert commerce("subscription", who)["prohibited"]
            capture("terms-prohibited-mobile")
        finally:
            browser("record", "stop")
        login(author, "/author/support/" + oid)
        browser("wait", "--text", "Списания запрещены")
        assert "Вернуть платёж" in browser("get", "text", "body")
        _, another = account()
        other, _, _ = notification(author, another, "352002")
        login(author, "/author/support/" + other)
        browser("set", "viewport", "1440", "1000")
        press(browser, "details:has([data-email-refusal]) summary")
        press(browser, "[data-email-refusal] button")
        assert not commerce("subscription", another)["prohibited"]
        check(browser, "receivedByEmail")
        capture("terms-support-desktop")
        press(browser, "[data-email-refusal] button")
        browser("wait", "--text", "Списания запрещены")
        assert commerce("subscription", another)["prohibited"]
    checks.append(
        "В браузере – редакции 1 и 4–6, смена условий, поддержка, оба запрета."
    )
