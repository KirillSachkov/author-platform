"""Check the learner's view of the synthetic map in the isolated migration."""
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlencode


class Feed(HTMLParser):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.materials = self.feed_depth = None
        self.links = []
        self.found = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "div":
            self.depth += 1
            if values.get("id") == "materials":
                self.materials = self.depth
            if self.materials and "feed" in values.get("class", "").split():
                self.feed_depth = self.depth
                self.found = True
        if tag == "a" and self.feed_depth:
            self.links.append(values["href"])

    def handle_endtag(self, tag):
        if tag == "div":
            if self.depth == self.feed_depth:
                self.feed_depth = None
            if self.depth == self.materials:
                self.materials = None
            self.depth -= 1


def filtered(library, **changes):
    values = dict(q="СВЕТ", course=library["courseId"], topic="Оптика", type="text", access="mine")
    return "/courses/library?" + urlencode({**values, **changes})


def check_library(get, library, active):
    def read(path):
        status, _, body = get(path)
        assert status == 200, (path, status)
        return body.decode()

    def count(path, expected):
        feed = Feed()
        feed.feed(read(path))
        assert feed.found
        assert sorted(feed.links) == sorted(expected), (path, feed.links, expected)
        return len(feed.links)

    lesson = f"/courses/{library['courseId']}/lessons/{library['materialId']}"
    both = [lesson, "/lessons/" + library["supplement"]] if active else [lesson]
    library["searchResults"] = count("/courses/library?" + urlencode({"q": "свет"}), both)
    library["filteredResults"] = count(filtered(library), [lesson])
    library["freeResults"] = count(filtered(library, access="open"), [])
    for change in (dict(q="облака"), dict(topic="Практикум"), dict(type="video")):
        count(filtered(library, **change), [])
    if active:
        guides = json.loads(read("/api/v1/courses/club/guides"))["guides"]
        assert len(guides) == 1 and guides[0]["title"] == "Практика света"
        steps = guides[0]["sections"][0]["steps"]
        assert [step["id"] for step in steps] == [library["materialId"], library["supplement"]]
        count(filtered(library, topic=""), [lesson])


def record_library(page, base, library, directory):
    from playwright.sync_api import expect

    for name, expected in (("Дневник.txt", "Время и направление тени\n".encode()),
                           ("Рассвет.webm", Path("tests/fixtures/recovery.webm").read_bytes())):
        with page.expect_download() as download:
            page.get_by_role("link", name=name).click()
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
    cards = page.locator("#materials .feed a")
    expect(cards).to_have_count(library["searchResults"])
    page.get_by_role("link", name="Оптика", exact=True).click()
    page.locator('[data-choice="topic:Оптика"][aria-current="true"]').wait_for()
    filters = page.get_by_role("button", name="Фильтры", exact=True)
    filters.click()
    for choice in ("type:text", "course:" + library["courseId"], "access:mine"):
        page.locator(f'[data-choice="{choice}"]').click()
        page.locator(f'[data-choice="{choice}"][aria-current="true"]').wait_for()
    page.locator('[data-choice="show"]').click()
    expect(cards).to_have_count(1)
    expect(cards).to_have_attribute("href", f"/courses/{library['courseId']}/lessons/{library['materialId']}")
    expect(cards).to_contain_text("Утренний свет")
    page.screenshot(path=directory / "library.png")
    filters.click()
    page.get_by_role("link", name="Бесплатные", exact=True).click()
    page.locator('[data-choice="access:open"][aria-current="true"]').wait_for()
    page.locator('[data-choice="show"]').click()
    page.get_by_text("Ничего не нашлось").wait_for()
    expect(cards).to_have_count(0)
    library["browser"] = "Скачаны оба файла, декодирован WebM, проверены поиск и фильтры"
