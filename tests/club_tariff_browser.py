"""Verify publishing and buyer confirmation on the same isolated stand as the API."""
from contextlib import contextmanager
from http.cookies import SimpleCookie
from pathlib import Path
import os

from cabinet_fixture import output, revision, web
from support_bank_fixture import wait


@contextmanager
def tariff_browser(prefix="club-117"):
    session = output("agent-browser", "session", "id", "--scope", "worktree", "--prefix", prefix)
    if os.getenv("GITHUB_ACTIONS") != "true":
        output("agent-worktree", "own", "--browser", "kirill-agents/" + session)
    proof = Path(".evidence") / ("stand-" + revision)
    proof.mkdir(parents=True, exist_ok=True)

    def browser(*args):
        return output("agent-browser", "--namespace", "kirill-agents", "--session", session, *args)

    def login(cookie, path):
        for name, value in SimpleCookie(cookie).items():
            browser("cookies", "set", name, value.value, "--url", web, "--http-only")
        browser("open", web + path)
        browser("snapshot", "-i")

    def capture(name):
        browser("eval", """(async () => {
          await document.fonts.ready;
          await Promise.allSettled(document.getAnimations().filter(animation =>
            Number.isFinite(animation.effect?.getComputedTiming().endTime))
            .map(animation => animation.finished));
        })()""")
        browser("wait", "--fn", "document.documentElement.scrollWidth <= innerWidth")
        browser("screenshot", str((proof / (name + ".png")).resolve()))

    try:
        yield browser, login, capture, proof
    finally:
        browser("close")


def check_prepayment(buyer, offer, order):
    with tariff_browser() as (browser, login, capture, proof):
        login(buyer, "/offers/" + offer)
        browser("set", "viewport", "390", "844")
        browser("wait", "--text", "Проверить статус заказа")
        capture("prepayment-link")
        browser("click", f'a[href="/orders/{order}"]')
        browser("wait", "--text", "Проверяем оплату")
        assert browser("get", "url") == web + "/orders/" + order
        capture("prepayment-order")


def publish_and_accept(author, buyer, current, proposed):
    with tariff_browser() as (browser, login, capture, proof):
        login(author, "/author/payments")
        browser("set", "viewport", "1440", "1000")
        browser("click", 'a[href="#tariff"]')
        browser("wait", "--fn", "document.querySelector('[data-club-tariff]').offsetHeight > 0")
        browser("snapshot", "-i")
        browser("select", '[name="months"]', "6")
        browser("select", '[name="recurring"]', "auto")
        browser("fill", '[name="price"]', "650")
        browser("fill", '[name="discountPrice"]', "520")
        browser("check", '[name="notify"]')
        browser("eval", "document.querySelector('[data-club-tariff]').scrollIntoView({block:'center'})")
        browser("snapshot", "-i")
        capture("tariff-author")
        browser("click", "[data-club-tariff] button")
        wait(lambda: current().get("proposal"))
        proposal = current()["proposal"]
        assert proposal == {**proposed, "id": proposal["id"]}
        browser("wait", "--text", "Клуб на 6 месяцев")
        login(buyer, "/club")
        browser("set", "viewport", "390", "844")
        browser("wait", "[data-accept-tariff]")
        assert "Принять новые условия" in browser("snapshot", "-i")
        browser("eval", "document.querySelector('[data-accept-tariff]').scrollIntoView({block:'center'})")
        browser("record", "start", str((proof / "price-change.webm").resolve()))
        capture("tariff-buyer")
        browser("check", "[name=clubAcceptance]")
        browser("check", "[name=consent]")
        browser("click", "[data-accept-tariff]")
        browser("wait", "--fn", "!document.querySelector('[data-accept-tariff]') && document.querySelector('#renewal-state')?.textContent.includes('520')")
        assert current()["amount"] == 52000
        capture("tariff-accepted")
        browser("record", "stop")
        annual = ".card.ink a[href^='/offers/']"
        assert "Перейти на год" in browser("snapshot", "-i")
        browser("click", annual)
        browser("wait", "--text", "Сначала отключи прежнее автопродление")
        assert "Оплатить" not in browser("snapshot", "-i")
        capture("annual-guidance")
        browser("click", 'a[href="/club#renewal-name"]')
        browser("wait", "[data-stop-renewal]")
        browser("eval", "document.querySelector('[data-stop-renewal]').scrollIntoView({block:'center'})")
        browser("click", "[data-stop-renewal]")
        browser("wait", "--text", "Отключено")
        assert current()["state"] == "cancelled"
        browser("eval", "document.querySelector('.card.ink a').scrollIntoView({block:'center'})")
        browser("click", annual)
        browser("wait", '[name="consent"]')
        assert "Оплатить" in browser("snapshot", "-i")
        capture("annual-checkout")
