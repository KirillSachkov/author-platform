"""Check the learner's view of the synthetic map in the isolated migration."""
import json
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse


class Feed(HTMLParser):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.materials = self.feed_depth = None
        self.cards = []
        self.title_depth = 0
        self.found = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "div":
            self.depth += 1
            if values.get("id") == "materials":
                self.materials = self.depth
            if self.materials and "kc-grid" in values.get("class", "").split():
                self.feed_depth = self.depth
                self.found = True
        # An empty result is the explicit notice inside the results, not a missing list.
        if tag == "p" and self.materials and "empty" in values.get("class", "").split():
            self.found = True
        if not self.feed_depth:
            return
        classes = set(values.get("class", "").split())
        if "kc" in classes:
            self.cards.append(("", values.get("href") if tag == "a" else None))
        if tag == "span" and (self.title_depth or "kc-title" in classes):
            self.title_depth += 1

    def handle_data(self, data):
        # The nested asterisk marks a new publication and is not part of its title.
        if self.title_depth == 1:
            title, route = self.cards[-1]
            self.cards[-1] = (title + data, route)

    def handle_endtag(self, tag):
        if tag == "span" and self.title_depth:
            self.title_depth -= 1
        if tag == "div":
            if self.depth == self.feed_depth:
                self.feed_depth = None
            if self.depth == self.materials:
                self.materials = None
            self.depth -= 1


def expected_cards(library, active):
    lesson = ("Утренний свет", f"/courses/{library['courseId']}/lessons/{library['materialId']}")
    supplement = ("Вечерний свет", "/lessons/" + library["supplement"])
    return [lesson, supplement] if active else [lesson]


def check_cards(html, expected, source):
    feed = Feed()
    feed.feed(html)
    assert feed.found
    path = urlparse(source)
    assert path.path == "/courses/library" and path.query
    back = urlencode({"from": path.path + "?" + path.query})
    destinations = [(title, route + "?" + back) for title, route in expected]
    assert Counter(feed.cards) == Counter(destinations), (feed.cards, destinations)
    return len(feed.cards)


def filtered(library, **changes):
    values = dict(q="СВЕТ", course=library["courseId"], topic="Оптика", type="text", access="mine")
    return "/courses/library?" + urlencode({**values, **changes})


def check_library(get, library, active):
    def read(path):
        status, _, body = get(path)
        assert status == 200, (path, status)
        return body.decode()

    def count(path, expected):
        return check_cards(read(path), expected, path)

    both = expected_cards(library, active)
    lesson = both[0]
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


def record_library(page, base, library, directory, active):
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
    search = page.get_by_role("searchbox", name="Поиск материалов")
    search.fill("СВЕТ")
    page.wait_for_url(lambda url: parse_qs(urlparse(url).query).get("q") == ["СВЕТ"])
    cards = page.locator("#materials .kc")
    expect(cards).to_have_count(library["searchResults"])
    check_cards(page.content(), expected_cards(library, active), page.url)

    def settled(count, **query):
        # The address changes only after the results of the last choice have replaced the list.
        values = parse_qs(urlparse(filtered(library, **query)).query)
        page.wait_for_url(lambda url: parse_qs(urlparse(url).query) == values)
        expect(page.locator("#materials[aria-busy]")).to_have_count(0)
        expect(cards).to_have_count(count)

    def pick(menu, option):
        page.locator(f'[aria-controls="kf-{menu}"]').click()
        page.locator(f"#kf-{menu}").get_by_role("menuitemradio", name=option, exact=True).click()

    pick("type", "Тексты")
    pick("topic", "Оптика")
    more = page.locator(".kf button[data-more]")
    expect(more).to_have_accessible_name("Фильтры")
    more.click()
    expect(more).to_have_attribute("aria-expanded", "true")
    page.locator(f'.kf-extra button[data-key="course"][value="{library["courseId"]}"]').click()
    access = page.get_by_role("group", name="Доступ")
    access.get_by_role("button", name="Доступные мне", exact=True).click()
    expect(access.get_by_role("button", name="Доступные мне", exact=True)).to_have_attribute("aria-pressed", "true")
    settled(1)
    check_cards(page.content(), expected_cards(library, False), page.url)
    page.screenshot(path=directory / "library.png")
    access.get_by_role("button", name="Бесплатные", exact=True).click()
    settled(0, access="open")
    expect(page.locator("#materials").get_by_text("Ничего не нашлось")).to_be_visible()
    check_cards(page.content(), [], page.url)
    library["browser"] = "Скачаны оба файла, декодирован WebM, проверены поиск и фильтры"
