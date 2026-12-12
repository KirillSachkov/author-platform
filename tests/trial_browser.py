"""Browser observations of the owner controls on the built synthetic stand."""
import re
from http.cookies import SimpleCookie
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def exercise(origin, owner, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        for width, height in [(390, 844), (1366, 850)]:
            browser = pw.chromium.launch(channel="chrome")
            try:
                viewport = dict(width=width, height=height)
                context = browser.new_context(viewport=viewport, record_video_dir=destination,
                                              record_video_size=viewport)
                try:
                    context.add_cookies([dict(name=name, value=value.value, url=origin, httpOnly=True)
                                         for name, value in SimpleCookie(owner).items()])
                    page = context.new_page()
                    page.goto(origin+"/author/verification")
                    page.get_by_role("link", name="Открыть проверочные профили").click()
                    page.get_by_role("button", name="Начать проверку «Участник клуба»").click()
                    def action(label, expected, after=None):
                        page.locator(".trial summary").click()
                        page.locator(".trial").get_by_text(expected, exact=False).first.wait_for()
                        renewal = page.locator(".trial p").filter(has_text=re.compile(r"Продление \d{4}-\d{2}-\d{2}"))
                        if after:
                            expect(renewal).not_to_contain_text(after)
                        date = renewal.inner_text().split()[1] if renewal.count() else None
                        if after:
                            assert date and date > after, (after, date)
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                        with page.expect_navigation():
                            page.get_by_role("button", name=label, exact=True).click()
                        return date
                    action("Завершить скидку", "Клуб доступен")
                    action("К концу членства", "120 ₽")
                    action("Задержать ответ", "Нет членства")
                    action("Подтвердить оплату", "Ожидаем ответ")
                    action("Вернуть платёж", "Оплачено")
                    action("Сбросить профиль", "Возврат подтверждён")
                    action("Завершить и очистить", "Клуб доступен")
                    page.get_by_role("heading", name="Годовой цикл").wait_for()
                    page.get_by_role("button", name="Начать проверку «Подписчик · полгода»").click()
                    action("Завершить скидку", "60 ₽")
                    due = action("Продлить по графику", "120 ₽")
                    assert due
                    action("Отключить продление", "Клуб доступен", after=due)
                    action("К концу членства", "Продление отключено")
                    action("Завершить и очистить", "Нет членства")
                    page.get_by_role("heading", name="Годовой цикл").wait_for()
                    expect(page.locator(".trial")).to_have_count(0)
                finally:
                    context.close()
                Path(page.video.path()).replace(destination / f"annual-{width}.webm")
            finally:
                browser.close()
