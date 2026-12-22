"""Browser evidence for the dedicated Linux Harness runner."""
from contextlib import contextmanager
from http.cookies import SimpleCookie
from pathlib import Path
from shutil import move
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

from cabinet_fixture import web


@contextmanager
def session(cookie, **settings):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        context = browser.new_context(**settings)
        try:
            context.add_cookies([dict(name=name, value=value.value, url=web, httpOnly=True)
                                 for name, value in SimpleCookie(cookie).items()])
            yield context.new_page()
        finally:
            context.close()
            browser.close()


def author_schedule(author, folder):
    with session(author) as page:
        for width, height in ((390,844), (1440,900)):
            page.set_viewport_size(dict(width=width, height=height))
            backgrounds = set()
            for theme in ("light", "dark"):
                page.emulate_media(color_scheme=theme)
                page.goto(web+"/author/live")
                page.evaluate("theme => localStorage.setItem('cabinet-theme', theme)", theme)
                page.reload()
                for title in ("Запланированы", "Разбор выпусков участников", "Созвон группы курса", "Вопросы о монтаже", "Новый эфир"):
                    assert page.get_by_text(title).first.is_visible()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                backgrounds.add(page.evaluate("getComputedStyle(document.body).backgroundColor + getComputedStyle(document.documentElement).backgroundColor"))
                page.screenshot(path=folder/f"author-{width}-{theme}.png")
            assert len(backgrounds) == 2, "Обе темы отрисовались одинаково"


def member_journey(cookie, folder, event, recording, course, lesson, data):
    viewport = dict(width=390, height=844)
    with TemporaryDirectory() as temp:
        with session(cookie, viewport=viewport, record_video_dir=temp, record_video_size=viewport) as page:
            page.goto(web+"/")
            page.goto(web+"/club")
            assert page.get_by_text("Курсы клуба", exact=True).first.is_visible()
            page.locator(f'a[href="/courses/{course}?published=1"]').first.click()
            page.locator(f'a[href*="/lessons/{lesson}"]:visible').first.click()
            page.locator('.acts:not(.end) [data-completed="true"]').wait_for(state="visible")
            page.goto(web+"/courses/live")
            page.get_by_role("link", name="Запись разбора монтажа", exact=False).click()
            page.wait_for_url(f"**/lessons/{recording}?*")
            with page.expect_download() as downloading:
                page.get_by_role("link", name="Запись разбора.webm").click()
            assert Path(downloading.value.path()).read_bytes() == data
            assert "/lessons/"+recording in page.url
        (video,) = Path(temp).glob("*.webm")
        move(video, folder/"club-journey.webm")
