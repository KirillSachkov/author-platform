"""Browser observations of the owner controls on the built synthetic stand."""
from http.cookies import SimpleCookie
from pathlib import Path
from playwright.sync_api import sync_playwright


def exercise(origin, owner, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        try:
            for width, height in [(390, 844), (1366, 850)]:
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
                    def action(label, expected):
                        page.locator(".trial summary").click()
                        page.locator(".trial").get_by_text(expected, exact=False).first.wait_for()
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                        with page.expect_navigation():
                            page.get_by_role("button", name=label, exact=True).click()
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
                    action("Продлить по графику", "120 ₽")
                    action("Отключить продление", "Клуб доступен")
                    action("К концу членства", "Продление отключено")
                    action("Завершить и очистить", "Нет членства")
                finally:
                    context.close()
                Path(page.video.path()).replace(destination / f"annual-{width}.webm")
        finally:
            browser.close()
