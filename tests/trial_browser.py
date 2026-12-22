"""Browser observations of the owner controls on the built synthetic stand."""

from calendar import monthrange
from datetime import date
import re
from http.cookies import SimpleCookie
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


# Both open and reset create an isolated database behind the 65 s gateway.
TRIAL_TIMEOUT_MS = 70_000


def expect_calendar_step(page, action, label, months):
    stamp = page.locator(".trial summary")
    match = re.search(r"(\d{4}-\d{2}-\d{2}) UTC$", stamp.inner_text())
    assert match
    before = date.fromisoformat(match[1])
    years, month = divmod(before.month - 1 + months, 12)
    year = before.year + years
    day = min(before.day, monthrange(year, month + 1)[1])
    action(label, "Без оплаты · Клуб доступен")
    expect(stamp).to_contain_text(date(year, month + 1, day).isoformat() + " UTC")


def open_trial(page, origin, role, label):
    url = f"{origin}/author/profiles/trial/{role}/open"
    button = page.get_by_role("button", name=f"Начать проверку «{label}»", exact=True)
    with page.expect_response(url, timeout=TRIAL_TIMEOUT_MS) as opened:
        button.press("Enter", timeout=TRIAL_TIMEOUT_MS)
    assert opened.value.status == 303 and opened.value.request.method == "POST"
    page.wait_for_url(origin + "/")
    expect(page.locator(".trial summary")).to_contain_text(label)


def start_from_home(page, origin, destination, width, role, label):
    """Open the entitled programme, visit a closed lesson and come back to it."""
    open_trial(page, origin, role, label)
    card = page.locator(".i-courses a.itile")
    expect(card).to_have_count(1)
    expect(card).to_contain_text("Наблюдение за светом")
    programme = card.get_attribute("href")
    assert re.fullmatch(r"/courses/[a-f0-9-]{36}\?published=1", programme)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.screenshot(path=destination / f"home-{role}-{width}.png", animations="disabled")
    card.focus()
    card.press("Enter")
    expect(page).to_have_url(origin + programme)
    lesson = page.locator(".prog a.les").filter(has_text="Вечерний свет")
    expect(lesson).to_have_count(1)
    route = lesson.get_attribute("href")
    assert route.startswith(programme.split("?")[0] + "/lessons/")
    with page.expect_response(origin + "/api/v1" + route + "/progress") as visit:
        lesson.click()
    assert visit.value.status == 200 and visit.value.json()["visitId"]
    expect(page.locator("article [data-completed]").first).to_be_visible()
    page.goto(origin + "/")
    resume = page.locator(".i-study a.iprimary")
    expect(resume).to_have_count(1)
    expect(resume).to_have_attribute("href", route)
    expect(page.locator(".i-study")).to_contain_text("Вечерний свет")
    page.screenshot(path=destination / f"home-resume-{role}-{width}.png", animations="disabled")
    return role


def other_profiles(page, origin, destination, width, action):
    """Observe home, protected navigation and the bank result for the six other profiles."""
    observed = []

    def start(role, label):
        open_trial(page, origin, role, label)

    def finish(role, state):
        page.evaluate("async () => { await document.fonts.ready }")
        page.screenshot(path=destination / f"home-{role}-{width}.png", animations="disabled")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        action("Завершить и очистить", state)
        page.get_by_role("heading", name="Годовой цикл").wait_for()
        expect(page.locator(".trial")).to_have_count(0)
        observed.append(role)

    start("guest", "Гость")
    expect(page.get_by_role("button", name="Войти через Telegram")).to_be_visible()
    page.locator(".trial").get_by_role("link", name="Открытый урок").click()
    expect(page.locator("article")).to_contain_text("Утренний свет")
    expect(page.locator("article [data-completed]")).to_have_count(0)
    finish("guest", "Без оплаты · Нет членства")

    start("registered", "Без покупок")
    page.goto(origin + "/courses?mine=1")
    expect(page.get_by_text("Пока нет начатых курсов", exact=True)).to_be_visible()
    finish("registered", "Без оплаты · Нет членства")

    start("recipient", "Получатель материала")
    page.goto(origin + "/courses/library?filter=received")
    expect(page.locator("main")).to_contain_text("Лист наблюдений")
    expect(page.locator("main")).not_to_contain_text("Вечерний свет")
    finish("recipient", "Без оплаты · Нет членства")

    start("buyer", "Покупатель курса")
    expect(page.locator(".i-study")).to_contain_text("Наблюдение за светом")
    page.locator(".i-courses a.itile").filter(has_text="Наблюдение за светом").click()
    expect(page.locator(".prog")).to_contain_text("Вечерний свет")
    finish("buyer", "Без оплаты · Нет членства")

    start("former", "Бывший участник")
    expect(page.get_by_text("Клуб закончился", exact=True)).to_be_visible()
    page.goto(origin + "/club")
    expect(page.locator("main")).to_contain_text("Вернуться в клуб")
    finish("former", "Оплачено · Нет членства")

    start("declined", "Отказ оплаты")
    expect(page.locator("main")).to_contain_text("Оплата не прошла")
    expect(page.locator("main")).not_to_contain_text("Наблюдение за светом")
    finish("declined", "Банк отказал · Нет членства")
    return observed


def exercise(origin, owner, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    seen = {}
    with sync_playwright() as pw:
        for width, height in [(390, 844), (1366, 850)]:
            browser = pw.chromium.launch(channel="chrome")
            try:
                # Keep Chrome alive until the recorded context finishes writing its video.
                browser.new_page()
                viewport = dict(width=width, height=height)
                context = browser.new_context(
                    viewport=viewport, record_video_dir=destination, record_video_size=viewport
                )
                try:
                    context.add_cookies(
                        [
                            dict(name=name, value=value.value, url=origin, httpOnly=True)
                            for name, value in SimpleCookie(owner).items()
                        ]
                    )
                    page = context.new_page()
                    page.goto(origin + "/author/verification")
                    page.get_by_role("link", name="Открыть проверочные профили").click()
                    observed = []
                    observed.append(
                        start_from_home(
                            page, origin, destination, width, "member", "Участник клуба"
                        )
                    )

                    def action(label, expected, after=None):
                        page.locator(".trial summary").click()
                        page.locator(".trial").get_by_text(expected, exact=False).first.wait_for()
                        renewal = page.locator(".trial p").filter(
                            has_text=re.compile(r"Продление \d{4}-\d{2}-\d{2}")
                        )
                        if after:
                            expect(renewal).not_to_contain_text(after)
                        date = renewal.inner_text().split()[1] if renewal.count() else None
                        if after:
                            assert date and date > after, (after, date)
                        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                        button = page.get_by_role("button", name=label, exact=True)
                        with page.expect_navigation(timeout=TRIAL_TIMEOUT_MS):
                            button.click(timeout=TRIAL_TIMEOUT_MS)
                        return date

                    action("Завершить скидку", "Клуб доступен")
                    action("К концу членства", "120 ₽")
                    action("Задержать ответ", "Нет членства")
                    action("Подтвердить оплату", "Ожидаем ответ")
                    action("Вернуть платёж", "Оплачено")
                    action("Сбросить профиль", "Возврат подтверждён")
                    action("Завершить и очистить", "Клуб доступен")
                    page.get_by_role("heading", name="Годовой цикл").wait_for()
                    observed.append(
                        start_from_home(
                            page, origin, destination, width, "subscriber", "Подписчик · полгода"
                        )
                    )
                    action("Завершить скидку", "60 ₽")
                    due = action("Продлить по графику", "120 ₽")
                    assert due
                    action("Отключить продление", "Клуб доступен", after=due)
                    action("К концу членства", "Продление отключено")
                    action("Завершить и очистить", "Нет членства")
                    page.get_by_role("heading", name="Годовой цикл").wait_for()
                    observed.append(
                        start_from_home(
                            page, origin, destination, width, "lifetime", "Бессрочный участник"
                        )
                    )
                    expect_calendar_step(page, action, "Через год", 12)
                    expect_calendar_step(page, action, "Через месяц", 1)
                    expect(page.locator(".i-study")).to_contain_text("Вечерний свет")
                    action("Завершить и очистить", "Без оплаты · Клуб доступен")
                    observed.append(
                        start_from_home(page, origin, destination, width, "multiple", "Курс и клуб")
                    )
                    route = page.locator(".i-study a.iprimary").get_attribute("href")
                    action("К концу членства", "Клуб доступен")
                    expect(page.get_by_text("Клуб закончился", exact=True)).to_be_visible()
                    expect(page.locator(".i-study")).to_contain_text("Вечерний свет")
                    resume = page.locator(".i-study a.iprimary")
                    expect(resume).to_have_accessible_name(re.compile(r"^Продолжить"))
                    expect(resume).to_have_attribute("href", route)
                    with page.expect_response(origin + "/api/v1" + route + "/progress") as visit:
                        resume.click()
                    assert visit.value.status == 200 and visit.value.json()["visitId"]
                    expect(page).to_have_url(origin + route)
                    expect(page.locator("article [data-completed]").first).to_be_visible()
                    # The lesson header leads back to its course; home is one step from the course.
                    course = route.split("/lessons/")[0]
                    back = page.locator(".object-heading a.object-back")
                    expect(back).to_have_accessible_name("К курсу")
                    expect(back).to_have_attribute("href", re.compile(re.escape(course) + r"(\?published=1)?$"))
                    expect(page.locator("a.lesson-course")).to_have_attribute("href", back.get_attribute("href"))
                    page.screenshot(
                        path=destination / f"home-retained-multiple-{width}.png",
                        animations="disabled",
                    )
                    programme = back.get_attribute("href")
                    back.click()
                    expect(page).to_have_url(origin + programme)
                    expect(page.locator(".prog")).to_contain_text("Вечерний свет")
                    page.goto(origin + "/")
                    expect(page.locator(".i-study")).to_contain_text("Вечерний свет")
                    expect(resume).to_have_attribute("href", route)
                    action("Завершить и очистить", "Нет членства")
                    page.get_by_role("heading", name="Годовой цикл").wait_for()
                    expect(page.locator(".trial")).to_have_count(0)
                    observed.extend(other_profiles(page, origin, destination, width, action))
                    assert len(set(observed)) == len(observed) == 10
                    seen[width] = observed
                finally:
                    context.close()
                Path(page.video.path()).replace(destination / f"annual-{width}.webm")
            finally:
                browser.close()
    return seen
