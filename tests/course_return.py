"""The marked buyer returns via the same private bot in a separate browser."""

import json
from cabinet_fixture import sql, web
from identity_fixture import decide, update
from stand_browser import capture_viewport, wait_for_layout
from stand_lock import hold_lock
from support_bank_fixture import wait


def approve(page, person, purpose):
    page("wait", "#telegram-command")
    command = page("get", "text", "#telegram-command")
    assert command.startswith("/start ")
    prompt = update(person, command)
    assert prompt["kind"] == "prompt" and prompt["purpose"] == purpose
    assert page("get", "text", "#telegram-attempt") == prompt["attemptId"][:8]
    assert decide(person, prompt)["kind"] == "message"


def complete_on_phone(page, lesson, evidence):
    page("set", "viewport", "390", "844")
    page("wait", f'a.les[href="{lesson}"]')
    page("click", f'a.les[href="{lesson}"]')
    page("wait", "--url", web + lesson)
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


def open_studied_lesson(desktop, course, lesson, evidence, via):
    desktop("click", f'a[href="/courses/{course}?published=1"]')
    desktop("wait", "--text", "Как устроен курс")
    link = f'a.les[href="{lesson}"]'
    desktop("wait", link + " .sti.done")
    capture_viewport(desktop, evidence / f"{via}-to-programme-1440.png", 1440, 900)
    desktop("click", link)
    desktop("wait", "--url", web + lesson)
    desktop("wait", '.acts:not(.end) [data-completed="true"][aria-pressed="true"]')
    capture_viewport(desktop, evidence / f"{via}-return-1440.png", 1440, 900)


def bot_return(phone, desktop, person, buyer, order, course, lesson, evidence):
    phone("open", web + "/account")
    phone("wait", "#telegram-link")
    phone("click", "#telegram-link")
    approve(phone, person, "link")
    phone("wait", "#telegram-complete")
    phone("click", "#telegram-complete")
    phone("wait", "--text", "Подключён")
    desktop("open", web + "/account")
    desktop("wait", "#sign-out")
    desktop("click", "#sign-out")
    desktop("wait", "#telegram-login")
    desktop("open", order)
    desktop("find", "role", "link", "click", "--name", "Войти в кабинет")
    desktop("wait", "#telegram-login")
    desktop("focus", "#telegram-login")
    desktop("press", "Enter")
    approve(desktop, person, "login")
    desktop("wait", "--url", order)
    desktop("wait", "--text", "Чек готов")
    who = json.loads(
        desktop("eval", """fetch('/api/v1/account').then(r=>r.json()).then(x=>x.accountId)""")
    )
    assert who == buyer
    open_studied_lesson(desktop, course, lesson, evidence, "bot")
