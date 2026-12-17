"""Observe the author's private revision and the buyer's unchanged lesson after each handoff."""

from contextlib import contextmanager
import json
from pathlib import Path

from cabinet_fixture import output, revision, web
from stand_browser import browser_command, sign_in


@contextmanager
def visit(folder, role, cookie, path):
    command = browser_command("handoff-" + role, worktree=folder.parents[1])

    def browser(*args):
        return output(*command, *args)

    try:
        sign_in(command, web, cookie)
        browser("open", web + path)
        yield browser
    finally:
        browser("close")


def views(browser, folder, name, selector, text):
    widths = []
    for width, height in [(390, 844), (1440, 960)]:
        browser("set", "viewport", str(width), str(height))
        browser("wait", selector)
        browser(
            "wait",
            "--fn",
            "document.fonts.status === 'loaded' && document.documentElement.scrollWidth <= innerWidth",
        )
        browser(
            "eval",
            "document.querySelector(" + json.dumps(selector) + ").scrollIntoView({block:'center'})",
        )
        browser(
            "eval",
            """(async () => {
          await document.fonts.ready;
          await Promise.allSettled(document.getAnimations().filter(animation =>
            Number.isFinite(animation.effect?.getComputedTiming().endTime))
            .map(animation => animation.finished));
        })()""",
        )
        assert text in browser("get", "text", selector)
        browser("screenshot", str(folder / f"cutover-{name}-{width}.png"))
        widths.append(width)
    return widths


def observe(proof, phase, author, buyer, route, material, block, published):
    folder = Path(proof).resolve()
    assert folder.name == "stand-" + revision and folder.parent.name == ".evidence"
    draft = block["body"]["text"]
    assert draft != published
    with visit(folder, "author", author, "/author/materials/" + material) as browser:
        part = f'[data-edit-block="edit-{block["id"]}"]'
        author_widths = views(browser, folder, phase + "-author", part, draft)
        form = f"#edit-{block['id']} form.blockform"
        assert browser("get", "attr", form, "data-version") == str(block["version"])

    with visit(folder, "buyer", buyer, "/" + route) as browser:
        selector = ".acts:not(.end) [data-completed]"
        browser("wait", selector)
        assert draft not in browser("get", "text", "body")
        assert browser("get", "attr", selector, "aria-pressed") == str(phase == "rollback").lower()
        if phase == "restore":
            browser("set", "viewport", "390", "844")
            browser("record", "start", str(folder / "cutover-completion.webm"), "--fps", "10")
            try:
                browser("focus", selector)
                # Hold each proven state long enough to read it in the recording.
                browser("wait", "1000")
                browser("press", "Enter")
                browser("wait", selector + '[aria-pressed="true"]:enabled')
                browser("wait", "1000")
                browser("reload")
                browser("wait", selector + '[aria-pressed="true"]:enabled')
                browser("wait", "1000")
            finally:
                browser("record", "stop")
        completed = browser("get", "attr", selector, "aria-pressed") == "true"
        assert completed == (phase != "seed")
        buyer_widths = views(browser, folder, phase + "-buyer", "article.lpad", published)
        assert draft not in browser("get", "text", "body")
    return dict(
        phase=phase,
        draftVersion=block["version"],
        authorWidths=author_widths,
        buyerWidths=buyer_widths,
        buyerCompleted=completed,
        publicationUnchanged=True,
    )
