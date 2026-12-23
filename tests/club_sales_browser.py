"""Control sales as author and retry an expired private checkout on a phone."""

from cabinet_fixture import web
from club_tariff_browser import tariff_browser
from support_bank_fixture import wait


def check_sales(author, settings, change):
    with tariff_browser("club-sale-150") as (browser, login, capture, _):
        login(author, "/author/payments")
        browser("set", "viewport", "1440", "1000")
        assert (
            browser(
                "eval", "document.querySelector('[data-club-sales]').getClientRects().length===0"
            )
            == "true"
        )
        browser("eval", """document.querySelector('a[href="#tariff"]').scrollIntoView({block:'center',behavior:'instant'})""")
        browser("click", 'a[href="#tariff"]')
        browser("wait", "--fn", "document.querySelector('[data-club-sales]').offsetHeight>0")
        browser("select", '[name="recurring"]', "auto")
        browser("select", '[name="months"]', "lifetime")
        browser(
            "wait",
            "--fn",
            """document.querySelector('[name="recurring"]').disabled &&
          document.querySelector('[name="recurring"]').value==='once' && document.querySelector('[data-auto]').hidden""",
        )
        browser(
            "eval", "document.querySelector('[data-club-tariff]').scrollIntoView({block:'start'})"
        )
        capture("club-sale-author")
        browser("uncheck", '[data-club-sales] [name="lifetime"]')
        rev = settings()["revision"]
        browser("focus", "[data-club-sales] button")
        browser("press", "Enter")
        wait(lambda: not settings()["lifetime"])
        browser("wait", f'[data-club-sales="{rev + 1}"]')
        browser("set", "viewport", "390", "844")
        browser("check", '[data-club-sales] [name="lifetime"]')
        concurrent = change(month=False)
        browser("click", "[data-club-sales] button")
        browser("wait", "--text", "Настройки уже изменились")
        browser(
            "eval", "document.querySelector('[data-club-sales]').scrollIntoView({block:'center'})"
        )
        capture("club-sale-conflict")
        assert settings() == concurrent and not concurrent["lifetime"]


def check_private_checkout(buyer, offer, parent, expire):
    with tariff_browser("club-restore-150") as (browser, login, capture, proof):
        login(buyer, "/club")
        browser("set", "viewport", "390", "844")
        browser("wait", "[data-restore-club]")
        browser(
            "eval", "document.querySelector('[data-restore-club]').scrollIntoView({block:'center'})"
        )
        assert "410,02" in browser("get", "text", "body")
        browser("record", "start", str((proof / "club-sale-recovery.webm").resolve()))
        capture("club-sale-recovery")
        browser("click", "[data-restore-club]")
        browser("wait", f'form[data-restore="{parent}"]')
        assert browser("get", "url") == web + "/offers/" + offer + "?restore=" + parent
        assert browser("get", "text", "h1") == "Восстановить подписку"
        assert "598" in browser("get", "text", "body")
        browser(
            "wait",
            "--fn",
            "!document.querySelector('.pper') && !document.querySelector('[name=consent]').checked",
        )
        capture("club-sale-checkout")
        browser("check", "[name=clubAcceptance]")
        browser("click", "form[data-restore] button[type=submit]")
        browser("wait", "--text", "Подтверди автопродление")
        browser("check", "[name=consent]")
        expire()
        browser("click", "form[data-restore] button[type=submit]")
        browser(
            "wait",
            "--fn",
            """location.pathname==='/club' &&
            document.querySelector('#renewal-state')?.textContent.includes('Банк отклонил оплату') &&
            !document.querySelector('[data-restore-club]')""",
        )
        assert "Восстановить подписку" not in browser("snapshot", "-i")
        capture("club-sale-expired")
        browser("record", "stop")
