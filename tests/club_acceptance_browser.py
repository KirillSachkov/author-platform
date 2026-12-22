"""Browser evidence for the dedicated Linux Harness runner."""
from contextlib import contextmanager
from http.cookies import SimpleCookie
from pathlib import Path
from shutil import move
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image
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
    with TemporaryDirectory() as temp, session(author) as page:
        reference = Path(temp) / "reference.html"
        subprocess.run(["python3", "design/tools/qa/build.py", "design/canvas/project/AuthorLives.dc.html",
                        str(reference)], check=True)
        for width, height, device in ((390,844,"p"), (1440,900,"d")):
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
            page.emulate_media(color_scheme="light")
            page.goto(reference.as_uri(), wait_until="domcontentloaded")
            # Show only this frame, using the same viewport as the application.
            page.evaluate("""device => {
                const frame = document.querySelector('.dev.'+device);
                document.body.replaceChildren(frame);
                frame.style.cssText = 'padding:0;border-radius:0';
                frame.querySelector('.scr').style.cssText = 'width:100vw;min-height:100vh;border-radius:0';
            }""", device)
            assert page.get_by_text("Разбор выпусков участников", exact=True).is_visible()
            page.screenshot(path=folder/f"reference-{width}-light.png")
            with Image.open(folder/f"reference-{width}-light.png") as original, Image.open(folder/f"author-{width}-light.png") as actual:
                pair = Image.new("RGB", (width*2, height))
                pair.paste(original, (0,0))
                pair.paste(actual, (width,0))
                pair.save(folder/f"pair-{width}-light.png")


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
