"""Cross-check the current backup status through the author API, key and cabinet."""

from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

from cabinet_fixture import expect, output, revision, web
from stand_browser import browser_command, capture_viewport, reveal, sign_in, wait_for_layout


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


def observe(command, folder, phase, labels, width):
    def browser(*args):
        return output(*command, *args)

    if phase:
        browser("reload")
    else:
        browser("click", 'a[href="/author/diagnostics"]')
    browser("wait", "--url", web + "/author/diagnostics")
    browser("wait", "--text", "Восстановленная запись")
    wait_for_layout(browser)
    view = browser("snapshot")
    assert revision[:12] in view and "управляемый бот" in view and "900 с" in view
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
    image = folder / f"diagnostics{phase}-{width}.png"
    capture_viewport(browser, image, width, 850)
    collisions = browser(
        "eval",
        """[...document.querySelectorAll('.rows .row')].flatMap(row => {
          const label = row.querySelector('.rt');
          const value = row.querySelector('strong');
          if (!label || !value) return [];
          const lines = el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return [...range.getClientRects()];
          };
          const values = lines(value);
          return lines(label).some(a => values.some(b =>
            a.top < b.bottom && b.top < a.bottom && a.right + 8 > b.left
          )) ? [label.innerText] : [];
        })""",
        "--json",
    )
    overlaps = json.loads(collisions)["data"]["result"]
    assert not overlaps, (width, overlaps)


@contextmanager
def diagnostic_views(author, token):
    if not os.getenv("RELIABILITY_BROWSER"):
        yield lambda report, phase: check_page(author, token, report)
        return
    folder = Path(os.environ["RELIABILITY_BROWSER"]).resolve()
    sessions = {}

    def verify(report, phase):
        labels = check_page(author, token, report)
        for width, command in sessions.items():
            observe(command, folder, phase, labels, width)

    with ExitStack() as stack:
        for width in (390, 320, 1280):
            command = browser_command(f"recovery112-{width}", worktree=folder.parents[1])
            sessions[width] = command
            stack.callback(output, *command, "close")
            output(*command, "set", "viewport", str(width), "850")
            sign_in(command, web, author)
            output(*command, "open", web + "/author/settings")
            if width == 390:
                output(*command, "record", "start", str(folder / "diagnostics.webm"))
                stack.callback(output, *command, "record", "stop")
                output(*command, "open", web + "/author/settings")
        yield verify
