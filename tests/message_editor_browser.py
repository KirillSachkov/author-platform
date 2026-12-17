"""Exercise the same saved post from the browser and the public author operation."""

from pathlib import Path
from tempfile import TemporaryDirectory
import json
from club_tariff_browser import tariff_browser


def replace_text(browser, area, text):
    field = "document.querySelector(" + json.dumps(area) + ")"
    browser(
        "eval",
        "(()=>{const e="
        + field
        + ";e.focus();const range=new Range(); range.selectNodeContents(e); const s=getSelection();s.removeAllRanges();s.addRange(range);})()",
    )
    browser("keyboard", "inserttext", text)
    browser("wait", "--fn", field + ".textContent===" + json.dumps(text))


def check_message_editor(owner, command, transport):
    with (
        tariff_browser("messages-157") as (browser, login, capture, proof),
        TemporaryDirectory() as temp,
    ):

        def wait(expr):
            browser("wait", "--fn", expr)

        def click(control):
            target = "document.querySelector(" + json.dumps(control) + ")"
            browser("eval", target + ".scrollIntoView({block:'center'})")
            wait(
                "(()=>{const b="
                + target
                + ",r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()"
            )
            browser("click", control)

        def damaged_reply(action, control):
            browser(
                "eval",
                """(() => {
              const send = window.fetch;
              window.fetch = async function(url, init) {
                if (url === '/api/v1/funnels' && init?.body && JSON.parse(init.body).action === 'ACTION') {
                  window.fetch = send;
                  const response = await send.call(this, url, init);
                  return response.ok ? Response.json({}) : response;
                }
                return send.call(this, url, init);
              };
            })()""".replace("ACTION", action),
            )
            click(control)
            wait(
                "!document.querySelector('#message-drafts').disabled && document.querySelector('#broadcast-result').textContent.length > 0"
            )
            assert "Не удалось подтвердить" in browser("get", "text", "#broadcast-result")
            click(control)

        def result(text):
            wait(
                "document.querySelector('#broadcast-result').textContent.includes("
                + json.dumps(text)
                + ")"
            )

        browser("set", "viewport", "390", "844")
        login(owner, "/author/funnels#messages")
        browser("wait", "#message-drafts")
        root = "#broadcast "
        area = root + "[data-field=text]"
        browser("fill", root + "[name=postTitle]", "Заметка о свете")
        browser("select", root + "[name=target]", "channel")
        replace_text(browser, area, "Памятка перед занятием")
        click(root + "[data-new-button]")
        browser("fill", root + "[data-label]", "К уроку")
        browser("fill", root + "[data-link]", "https://example.test/lesson")
        note = Path(temp) / "Свет.txt"
        note.write_text("Работа со светом")
        browser("upload", root + "[data-upload]", str(note))
        browser("wait", root + "[data-files] a")
        # A first write may be lost before reaching the server or after commit.
        browser("network", "route", "**/api/v1/funnels", "--abort")
        try:
            click(root + "[type=submit]")
            result("Нет ответа")
        finally:
            browser("network", "unroute", "**/api/v1/funnels")
        click("#message-reload")
        wait("!document.querySelector('#message-drafts').disabled")
        assert browser("get", "text", area) == "Памятка перед занятием"
        assert browser("get", "value", root + "[name=postTitle]") == "Заметка о свете"
        browser(
            "eval",
            """(() => {
              const send = window.fetch;
              window.fetch = async function(url, init) {
                if (url === '/api/v1/funnels' && init?.body && JSON.parse(init.body).action === 'compose') {
                  window.fetch = send;
                  await send.call(this, url, init);
                  throw new TypeError("synthetic disconnect");
                }
                return send.call(this, url, init);
              };
            })()""",
        )
        click(root + "[type=submit]")
        result("Нет ответа")
        click("#message-reload")
        result("Открыта редакция 1")
        assert browser("get", "value", "#message-history") == "1"
        item = next(i for i in command("messages")["messages"] if i["title"] == "Заметка о свете")
        post = command("message", id=item["id"])["draft"]
        assert post["body"]["buttons"] == [dict(label="К уроку", url="https://example.test/lesson")]
        assert post["body"]["media"][0]["name"] == note.name
        assert transport("tick") == {"kind": "idle"}
        damaged_reply("trial", "#message-trial")
        result("Проба поставлена")
        sent = transport("tick")
        assert transport("tick") == {"kind": "idle"}
        assert sent["method"] == "sendDocument" and sent["text"] == post["body"]["text"]
        browser("record", "start", str((proof / "message-review.webm").resolve()))
        click("#message-review")
        browser("wait", "#message-confirm")
        wait(
            "document.querySelector('#message-confirm').disabled && !document.querySelector('#message-consent').checked"
        )
        click("#message-consent")
        wait("!document.querySelector('#message-confirm').disabled")
        capture("message-review-mobile")
        replace_text(browser, area, "Вторая версия")
        wait("document.querySelector('#message-approval').hidden")
        click("#message-review")
        result("Сначала сохрани")
        assert transport("tick") == {"kind": "idle"}
        # The write can commit even if the follow-up history request is lost.
        browser(
            "eval",
            """(() => {
              const send = window.fetch;
              window.fetch = function(url, init) {
                if (url === '/api/v1/funnels' && init?.body && JSON.parse(init.body).action === 'message') {
                  window.fetch = send;
                  return Promise.reject(new TypeError("synthetic disconnect"));
                }
                return send.call(this, url, init);
              };
            })()""",
        )
        click(root + "[type=submit]")
        wait(
            "!document.querySelector('#message-drafts').disabled && document.querySelector('#broadcast-result').textContent.length > 0"
        )
        assert command("message", id=item["id"])["revision"] == 2
        assert browser("get", "value", "#message-history") == "2"
        result("Сохранена редакция 2")
        click("#message-trial")
        result("Проба поставлена")
        assert transport("tick")["text"] == "Вторая версия"
        browser("record", "stop")
        browser("set", "viewport", "1440", "1000")
        login(owner, "/author/funnels#messages")
        wait(
            "document.querySelector('#message-drafts option[value=\\\""
            + item["id"]
            + "\\\"]')!==null"
        )
        wait("!document.querySelector('#message-drafts').disabled")
        browser("select", "#message-drafts", item["id"])
        wait("document.querySelector('#broadcast [data-field=text]').textContent==='Вторая версия'")
        wait(
            "!document.querySelector('#message-history').disabled && document.querySelector('#message-history').options.length===2"
        )
        browser("select", "#message-history", "1")
        wait(
            "document.querySelector('#broadcast [data-field=text]').textContent==='Памятка перед занятием'"
        )
        click(root + "[type=submit]")
        result("Сохранена редакция 3")
        click("#message-review")
        browser("wait", "#message-confirm")
        capture("message-review-desktop")
        click("#message-consent")
        # A failed switch must not leave the previous edition ready for delivery.
        browser("network", "route", "**/api/v1/funnels", "--abort")
        try:
            browser("select", "#message-history", "2")
            wait(
                "!document.querySelector('#message-history').disabled && document.querySelector('#broadcast-result').textContent.length > 0"
            )
            assert (
                browser(
                    "eval",
                    "document.querySelector('#message-history').value==='3' && document.querySelector('#message-approval').hidden && document.querySelector('#message-confirm').disabled && !document.querySelector('#message-consent').checked",
                )
                == "true"
            )
            assert transport("tick") == {"kind": "idle"}
        finally:
            browser("network", "unroute", "**/api/v1/funnels")
        click("#message-review")
        browser("wait", "#message-confirm")
        click("#message-consent")
        damaged_reply("confirm", "#message-confirm")
        result("Передано в очередь")
        published = transport("tick")
        assert published["channel"] == "publish" and published["method"] == "sendDocument"
        assert transport("tick") == {"kind": "idle"}
        view = command("message", id=item["id"])
        assert view["draft"] == post and [h["revision"] for h in view["history"]] == [3, 2, 1]

        # A restore must not cancel a newer scheduled edition that this editor never opened.
        from datetime import datetime, timedelta, timezone
        from uuid import uuid4

        key = item["id"]
        future = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat().replace("+00:00", "Z")
        current = command(
            "compose",
            id=key,
            expectedRevision=3,
            draft=dict(post, sendAt=future, title="Новая редакция"),
        )
        assert current["revision"] == 4
        version = dict(id=key, expectedRevision=4)
        approval = command("review", **version)["approval"]
        operation = str(uuid4())
        command("confirm", **version, operationId=operation, approval=approval, confirmed=True)
        wait("!document.querySelector('#message-history').disabled")
        browser("select", "#message-history", "2")
        wait("document.querySelector('#broadcast [data-field=text]').textContent==='Вторая версия'")
        click(root + "[type=submit]")
        result("Черновик изменился")
        assert command("status", operationId=operation)["deliveries"] == {"pending": 1}
        assert command("message", id=key)["revision"] == 4
        click("#message-reload")
        result("Отправка уже подтверждена")
        browser("eval", "window.confirm=()=>true")
        damaged_reply("cancelMessage", "#message-cancel")
        result("Оставшиеся отправки отменены")
        assert command("status", operationId=operation)["deliveries"] == {"suppressed": 1}
        assert transport("tick") == {"kind": "idle"}
        login(owner, "/author/announcements/new")
        news = "#announcement "
        browser("wait", news + "[name=title]")
        browser("fill", news + "[name=title]", "Встреча в клубе")
        browser("fill", news + "[name=text]", "Повторяем упражнение")
        click(news + "label:has([name=audience][value=club])")
        click(news + "[name=publish]")
        click(news + "[name=notify]")
        wait("document.querySelector('[data-news-submit]').textContent==='Проверить отправку'")
        click("[data-news-submit]")
        wait(
            "document.querySelector('[data-news-exact]').textContent.includes('Повторяем упражнение')"
        )
        assert (
            browser(
                "eval",
                "document.querySelector('[data-news-submit]').disabled && !document.querySelector('[data-news-consent]').checked",
            )
            == "true"
        )
        assert transport("tick") == {"kind": "idle"}
        click("[data-news-consent]")
        browser("fill", news + "[name=text]", "Исправленное упражнение")
        wait(
            "document.querySelector('[data-news-review]').hidden && !document.querySelector('[data-news-consent]').checked"
        )
        click("[data-news-submit]")
        wait(
            "document.querySelector('[data-news-exact]').textContent.includes('Исправленное упражнение')"
        )
        exact = "Клуб · редакция 1\nТолько в Telegram\nАдресатов в Telegram · 0\n\nВстреча в клубе\n\nИсправленное упражнение"
        wait("document.querySelector('[data-news-exact]').textContent===" + json.dumps(exact))
        capture("message-review-news")
        click("[data-news-consent]")
        click("[data-news-submit]")
        wait("document.querySelector('#announcement').inert")
        assert transport("tick") == {"kind": "idle"}
