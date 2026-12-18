"""Cross-check the current backup status through the author API, key and cabinet."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import struct
from urllib.request import Request, urlopen

from cabinet_fixture import expect, output, revision, web
from stand_browser import browser_command, reveal, sign_in, wait_for_layout


def check_page(author, token, report):
    with urlopen(
        Request(web + "/api/v1/diagnostics", headers={"Authorization": "Bearer " + token})
    ) as response:
        result = json.load(response)
    assert result == expect(200, "diagnostics", session=author)[1]
    assert result["state"] == "current" and result["report"] == report
    with urlopen(Request(web + "/author/diagnostics", headers={"Cookie": author})) as response:
        page = response.read().decode()
    assert "Восстановленная запись" in page and revision[:12] in page
    labels = {
        "Резервирование": "В норме" if report["checks"]["backup"] else "Сбой",
        "Суточные копии": f"{report['dailyCopies']} из 30",
    }
    for name, value in labels.items():
        assert f">{name}</span><strong>{value}</strong>" in page, name
    return labels


def observe(browser, folder, phase, labels):
    if phase:
        browser("reload")
    else:
        browser("click", 'a[href="/author/diagnostics"]')
    browser("wait", "--url", web + "/author/diagnostics")
    browser("wait", "--text", "Восстановленная запись")
    view = browser("snapshot")
    assert revision[:12] in view and "управляемый бот" in view and "900 с" in view
    for width in (390, 1280):
        browser("set", "viewport", str(width), "850")
        wait_for_layout(browser)
        for label, value in labels.items():
            reveal(browser, ".row .rt", label)
            actual = browser(
                "eval",
                f"""[...document.querySelectorAll('.row .rt')]
                  .find(el => el.innerText === {json.dumps(label)})
                  .nextElementSibling.innerText""",
                "--json",
            )
            assert json.loads(actual)["data"]["result"] == value
        assert json.loads(
            browser("eval", "document.documentElement.scrollWidth <= innerWidth", "--json")
        )["data"]["result"]
        image = folder / f"diagnostics{phase}-{width}.png"
        browser("screenshot", str(image), "--full")
        with image.open("rb") as stream:
            header = stream.read(24)
        assert header[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">I", header[16:20])[0] == width


@contextmanager
def diagnostic_views(author, token):
    if not os.getenv("RELIABILITY_BROWSER"):
        yield lambda report, phase: check_page(author, token, report)
        return
    folder = Path(os.environ["RELIABILITY_BROWSER"]).resolve()
    command = browser_command("recovery112", worktree=folder.parents[1])

    def browser(*args):
        return output(*command, *args)

    try:
        sign_in(command, web, author)
        browser("open", web + "/author/settings")
        browser("record", "start", str(folder / "diagnostics.webm"))
        browser("open", web + "/author/settings")
        yield lambda report, phase: observe(
            browser, folder, phase, check_page(author, token, report)
        )
        browser("record", "stop")
    finally:
        browser("close")
