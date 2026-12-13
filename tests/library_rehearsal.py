"""Check the learner's view of the synthetic map in the isolated migration."""
import json
from pathlib import Path
from urllib.parse import urlencode


def filtered(library, **changes):
    values = dict(q="СВЕТ", course=library["courseId"], topic="Оптика", type="text", access="mine")
    return "/courses/library?" + urlencode({**values, **changes})


def check_library(get, library, active):
    def read(path):
        status, _, body = get(path)
        assert status == 200, (path, status)
        return body.decode()

    def titles(path):
        html = read(path)
        return [name for name in ("Утренний свет", "Вечерний свет") if name in html]

    lesson = "Утренний свет"
    both = [lesson, "Вечерний свет"] if active else [lesson]
    assert titles("/courses/library?" + urlencode({"q": "свет"})) == both
    assert titles(filtered(library)) == [lesson]
    for change in (dict(q="облака"), dict(topic="Практикум"), dict(type="video"), dict(access="open")):
        assert titles(filtered(library, **change)) == []
    if active:
        guides = json.loads(read("/api/v1/courses/club/guides"))["guides"]
        assert len(guides) == 1 and guides[0]["title"] == "Практика света"
        steps = guides[0]["sections"][0]["steps"]
        assert [step["id"] for step in steps] == [library["materialId"], library["supplement"]]
        assert titles(filtered(library, topic="")) == [lesson]
    library["searchResults"] = len(both)
    library["filteredResults"] = 1
    library["freeResults"] = 0


def record_library(page, base, library, directory):
    for name, expected in (("Дневник.txt", "Время и направление тени\n".encode()),
                           ("Рассвет.webm", Path("tests/fixtures/recovery.webm").read_bytes())):
        with page.expect_download() as download:
            page.get_by_role("link", name=name).first.click()
        data = Path(download.value.path()).read_bytes()
        assert data == expected
    # Decode the downloaded WebM locally. No provider or third-party URL is involved.
    player = page.context.new_page()
    try:
        player.set_content('<video muted></video>')
        player.evaluate("""async bytes => {
            const video = document.querySelector("video")
            video.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type:"video/webm"}))
            await video.play()
        }""", list(data))
        player.wait_for_function("document.querySelector('video').currentTime > 0 && document.querySelector('video').videoWidth > 0")
    finally:
        player.close()
        player.video.delete()
    page.goto(base + "/courses/library")
    search = page.get_by_role("searchbox", name="Поиск по знаниям")
    search.fill("СВЕТ")
    search.press("Enter")
    page.wait_for_url("**/courses/library?q=*")
    page.get_by_role("link", name="Оптика", exact=True).click()
    page.locator('[data-choice="topic:Оптика"][aria-current="true"]').wait_for()
    filters = page.get_by_role("button", name="Фильтры", exact=True)
    filters.click()
    for choice in ("type:text", "course:" + library["courseId"], "access:mine"):
        page.locator(f'[data-choice="{choice}"]').click()
        page.locator(f'[data-choice="{choice}"][aria-current="true"]').wait_for()
    page.locator('[data-choice="show"]').click()
    page.get_by_text("Утренний свет", exact=True).first.wait_for()
    page.screenshot(path=directory / "library.png")
    filters.click()
    page.get_by_role("link", name="Бесплатные", exact=True).click()
    page.locator('[data-choice="access:open"][aria-current="true"]').wait_for()
    page.locator('[data-choice="show"]').click()
    page.get_by_text("Ничего не нашлось").wait_for()
    library["browser"] = "Скачаны оба файла, декодирован WebM, проверены поиск и фильтры"
