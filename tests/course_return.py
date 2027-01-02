"""The marked buyer returns via the same private bot in a separate browser."""

import json

from cabinet_fixture import sql, web
from identity_fixture import decide, update
from stand_browser import capture_viewport, reveal, wait_for_layout
from stand_lock import hold_lock
from support_bank_fixture import wait


def approve(page, person, purpose):
    page("wait", "#telegram-controlled")
    command = page("get", "attr", "#telegram-controlled", "data-command")
    assert command.startswith("/start ")
    prompt = update(person, command)
    assert prompt["kind"] == "prompt" and prompt["purpose"] == purpose
    assert decide(person, prompt)["kind"] == "message"


def follow(page, selector, path):
    reveal(page, selector)
    page("focus", selector)
    page("press", "Enter")
    page("wait", "--fn", "location.href === " + json.dumps(web + path))


def programme_lesson_link(lesson):
    return f'a.ncc-lesson[href="{lesson}"]'


def open_from_programme(page, lesson):
    course = lesson.split("/lessons/")[0] + "?published=1"
    assert page("get", "url") == web + course
    follow(page, programme_lesson_link(lesson), lesson)
    page("wait", "--fn", "Boolean(document.querySelector(" +
         json.dumps(f'a[data-return][href="{course}"][title="К программе"]') + "))")


def complete_on_phone(page, lesson, evidence):
    page("set", "viewport", "390", "844")
    open_from_programme(page, lesson)
    button = '.acts:not(.end) [data-completed="false"]'
    page("wait", button)
    wait_for_layout(page)
    progress = web + "/api/v1" + lesson + "/progress"
    page("record", "start", str((evidence / "lesson-retry-390.webm").resolve()), "--fps", "10")
    try:
        # A failed request must not show a completed lesson.
        page("network", "route", progress, "--abort")
        try:
            page("focus", button)
            page("press", "Enter")
            page("wait", "--text", "Не удалось сохранить отметку")
            page("wait", button + ":enabled")
            page(
                "wait",
                "--fn",
                "getComputedStyle(document.querySelector('[data-toasts] .toast')).opacity === '1'",
            )
            # The toast disappears at animation end. Check that the same error spans the frame.
            capture_viewport(page, evidence / "lesson-retry-390.png", 390, 844, transient=True)
            assert "Не удалось сохранить отметку" in page("get", "text", "[data-toasts]")
            page("wait", "650")
        finally:
            page("network", "unroute", progress)
        # Hold the real response until we have observed both controls disabled.
        with hold_lock("LOCK TABLE learning_lessons IN SHARE MODE"):
            page("focus", button)
            assert "Не удалось сохранить отметку" in page("get", "text", "[data-toasts]")
            page("press", "Enter")
            wait(
                lambda: sql("""SELECT EXISTS (SELECT FROM pg_locks
                WHERE relation='learning_lessons'::regclass AND NOT granted)""")
                == "t"
            )
            page(
                "wait",
                "--fn",
                """document.querySelectorAll(
              '.acts button[data-completed="false"]:disabled').length===2""",
            )
            assert "Не удалось сохранить" not in page("get", "text", "[data-toasts]")
            capture_viewport(page, evidence / "lesson-pending-390.png", 390, 844)
            page("wait", "900")
        page(
            "wait",
            "--fn",
            """document.querySelectorAll(
            '.acts button[data-completed="true"][aria-pressed="true"]:enabled').length===2""",
        )
        assert "Не удалось сохранить" not in page("get", "text", "[data-toasts]")
        capture_viewport(page, evidence / "lesson-studied-390.png", 390, 844)
        page("wait", "900")
    finally:
        page("record", "stop")


def check_saved_mark(desktop, buyer, lesson):
    material = lesson.rsplit("/", 1)[-1]
    stored = sql(
        """SELECT count(*) FROM learning_lessons
           WHERE account_id=:'buyer' AND material=:'material' AND completed""",
        buyer=buyer,
        material=material,
    )
    assert stored == "1", "Нет отметки покупателя в базе"
    observed = desktop(
        "eval",
        f"""(async () => {{
            const who = await fetch('/api/v1/account');
            const view = await fetch({json.dumps("/api/v1" + lesson)});
            const lesson = await view.json();
            return [who.status, (await who.json()).accountId === {json.dumps(buyer)},
                    view.status, lesson.material?.id === {json.dumps(material)},
                    lesson.completed === true];
        }})()""",
    )
    assert json.loads(observed) == [200, True, 200, True, True], (
        "Не совпали кабинет, урок или отметка в API"
    )


def open_studied_lesson(desktop, course, lesson, evidence, via, *, order, buyer):
    desktop("wait", "--url", order)
    assert desktop("get", "url") == order
    # A press while the page is still settling misses the line.
    reveal(desktop, ".order-details > summary")
    desktop("click", ".order-details > summary")
    reveal(desktop, ".order-details p.fine", "Чек готов")
    reveal(desktop, ".order-details p.fine", "Заказ " + order.rsplit("/", 1)[-1])
    check_saved_mark(desktop, buyer, lesson)

    # The receipt already shows the lesson title. Verify the programme itself.
    path = f"/courses/{course}?published=1"
    follow(desktop, f'.order-details a.row[href="{path}"]', path)
    link = programme_lesson_link(lesson)
    reveal(desktop, link + " .ncc-tick")
    reveal(desktop, link + " .ncc-title", "Как устроен курс")
    capture_viewport(desktop, evidence / f"{via}-to-programme-1440.png", 1440, 900)

    open_from_programme(desktop, lesson)
    material = lesson.rsplit("/", 1)[-1]
    actions = f'.acts:not(.end):has([data-share="/lessons/{material}"])'
    reveal(desktop, actions + ' [data-completed="true"][aria-pressed="true"]')
    capture_viewport(desktop, evidence / f"{via}-return-1440.png", 1440, 900)


def bot_return(phone, desktop, person, buyer, order, course, lesson, evidence):
    phone("open", web + "/account")
    phone("wait", "#telegram-link")
    phone("click", "#telegram-link")
    approve(phone, person, "link")
    phone("wait", "--text", "Подключён")
    desktop("open", web + "/account")
    desktop("wait", "#sign-out")
    desktop("click", "#sign-out")
    desktop("wait", "#telegram-login")
    desktop("open", order)
    desktop("find", "role", "link", "click", "--name", "Войти в кабинет")
    desktop("wait", "#telegram-login:not([disabled])")
    desktop("focus", "#telegram-login")
    desktop("press", "Enter")
    approve(desktop, person, "login")
    open_studied_lesson(desktop, course, lesson, evidence, "bot", order=order, buyer=buyer)
