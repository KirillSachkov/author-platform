"""Exercise the author, MCP and both versions of the controlled bot."""

import json
import os
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

from club_tariff_browser import tariff_browser
from controlled_evidence import report_passed
from identity_fixture import (
    account,
    begin,
    bot,
    decide,
    expect,
    output,
    sql,
    start,
    status,
    update,
    updates,
    user,
    web,
)

slug = "proof_" + uuid4().hex[:12]
offer = str(uuid4())
source = "entry_" + uuid4().hex[:12]
message = '🚀 <b>Тема</b> <a href="https://example.test/?a=1&amp;b=2">урока</a> <code>123</code>'
draft = dict(
    title="Свет и тень",
    material=dict(title="Памятка", content="Настройка света"),
    first="start",
    steps=[
        dict(
            id="start",
            format="rich",
            text=message,
            offerId=offer,
            delaySeconds=0,
            choices=[dict(label="Свет", next="a"), dict(label="Тень", next="b")],
        ),
        dict(id="a", text="A", delaySeconds=0),
        dict(id="b", text="Б", delaySeconds=0),
    ],
)
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
email, author = account()
runner = ["docker", "exec", "-e", "TELEGRAM_ACCOUNT_URL=" + web + "/account", bot, "node"]


def command(action, **fields):
    return expect(200, "funnels", dict(action=action, **fields), author)[1]


def old_reservation():
    # The preceding bot reserves with an empty body and a strict response schema.
    return json.loads(
        output(
            *runner,
            "--input-type=module",
            "-e",
            """
      const response=await fetch(new URL('/api/v1/internal/funnels/reserve',process.env.API_URL),{
        method:'POST',headers:{Authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,
        'Content-Type':'application/json'},body:'{}'});
      if (!response.ok) throw Error('Reservation failed');
      console.log(await response.text());
    """,
        )
    )


def next_message():
    return json.loads(
        output(
            *runner,
            "--input-type=module",
            "-e",
            """
      import {claimFunnel,dispatchFunnel,acknowledgeFunnel,funnelMessage} from './dist/apps/telegram/delivery.js';
      const job=await claimFunnel();
      if(!job)throw Error('Missing test delivery');
      const status = await dispatchFunnel(job.id,'delivered');
      if(!['send','delivered'].includes(status))throw Error('Delivery unavailable');
      const msg=funnelMessage(job);
      const content=msg.method==='sendDocument'?{document:true,chat_id:job.chat}:JSON.parse(msg.body);
      if(status === 'send')await acknowledgeFunnel(job.id,'delivered');
      console.log(JSON.stringify({id:job.id,...content}));
    """,
        )
    )


def delivered(recipient, trial):
    assert next_message()["document"]
    if not trial: update(recipient,"/subscribe")
    current = old_reservation()
    assert current is None, "A client without formatting support reserved a formatted delivery"
    assert (
        sql(
            "SELECT state FROM funnels.delivery WHERE contact_id=:'u' AND step_id='start' ORDER BY due_at DESC LIMIT 1",
            u=str(recipient),
        )
        == "pending"
    )
    result = next_message()
    assert result["chat_id"] == str(recipient)
    assert result["text"] == "🚀 Тема урока 390"
    assert result["entities"] == [
        dict(type="bold", offset=3, length=4),
        dict(type="text_link", offset=8, length=5, url="https://example.test/?a=1&b=2"),
        dict(type="code", offset=14, length=3),
    ]
    offer_path = web + "/offers/" + offer + ("" if trial else "?source=" + source)
    assert result["reply_markup"]["inline_keyboard"] == [
        [dict(text="Открыть предложение", url=offer_path)],
        [dict(text="Свет", callback_data="f:" + result["id"] + ":0")],
        [dict(text="Тень", callback_data="f:" + result["id"] + ":1")],
    ]
    update(recipient, "f:" + result["id"] + ":1", True)
    assert next_message()["text"] == "Б"


def browser_editor():
    from message_editor_browser import replace_text

    with tariff_browser("format-156") as (browser, login, capture, proof):
        step = "#steps > fieldset:first-child "
        area = step + '[data-field="text"]'
        preview = step + "[data-proof]"
        field = "document.querySelector(" + json.dumps(area) + ")"

        def wait_until(expression):
            browser("wait", "--fn", expression)

        def click(control):
            target = "document.querySelector(" + json.dumps(control) + ")"
            browser("eval", target + ".scrollIntoView({block:'center'})")
            wait_until(
                """(() => {
                const b="""
                + target
                + """, r=b.getBoundingClientRect();
                return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            })()"""
            )
            browser("click", control)

        def select_text(start, end):
            browser(
                "eval",
                """(()=>{
            const field="""
                + field
                + """;field.focus();
            const cursor=document.createTreeWalker(field,NodeFilter.SHOW_TEXT),range=new Range();
            let at=0,set=false;
            for(let n=cursor.nextNode();n;n=cursor.nextNode()){
              const last=at+n.length;
              if(!set && last>=START){range.setStart(n,START-at);set=true}
              if(last>=END){range.setEnd(n,END-at);break}
              at=last;
            }
            getSelection().removeAllRanges();getSelection().addRange(range);
            })()""".replace("START", str(start)).replace("END", str(end)),
            )

        def mark(style):
            click(step + '[data-style="' + style + '"]')

        def open_draft(code):
            login(author, "/author/funnels")
            wait_until(f"document.querySelector('#drafts option[value={slug}]') !== null")
            browser("select", "#drafts", slug)
            browser("wait", area + " strong")
            wait_until(field + ".textContent === " + json.dumps("🚀 Тема урока " + code))
            click(step + "[data-message-preview] summary")
            assert browser("get", "text", preview) == "🚀 Тема урока " + code
            assert browser("get", "attr", preview + " a", "href") == "https://example.test/?a=1&b=2"
            assert browser("get", "text", preview + " code") == code

        browser("set", "viewport", "390", "844")
        open_draft("123")
        assert (
            browser(
                "eval",
                "getComputedStyle(document.querySelector('[data-proof] a')).textDecorationLine.includes('underline')",
            )
            == "true"
        )
        replace_text(browser, area, "<pre>5 &lt; 9</pre>")
        select_text(0, 5)
        mark("b")
        assert browser("get", "text", area + " strong") == "<pre>"
        assert browser("get", "text", preview) == "<pre>5 &lt; 9</pre>"
        assert browser("eval", field + ".querySelector('pre')===null") == "true"
        replace_text(browser, area, "слово" * 60)
        select_text(0, 300)
        mark("pre")
        browser("wait", preview + " pre")
        assert browser("eval", "document.documentElement.scrollWidth <= innerWidth") == "true"
        browser("record", "start", str((proof / "funnel-format.webm").resolve()))
        replace_text(browser, area, "🚀 Тема урока 390")
        select_text(3, 7)
        mark("blockquote")
        assert browser("get", "text", area + " blockquote") == "Тема"
        select_text(3, 7)
        mark("clear")
        wait_until(field + ".querySelector('blockquote')===null")
        select_text(3, 7)
        mark("b")
        browser("wait", preview + " strong")
        select_text(8, 13)
        mark("a")
        browser(
            "fill",
            step + "[data-address]",
            'https://example.test/">1</a><b>другой</b><a href="https://example.test/',
        )
        click(step + "[data-link-apply]")
        wait_until(
            "document.querySelector('[data-composer-error]').textContent.includes('адрес ссылки')"
        )
        wait_until(field + ".querySelector('a')===null")
        browser("fill", step + "[data-address]", "https://example.test/?a=1&b=2")
        click(step + "[data-link-apply]")
        browser("wait", preview + " a")
        select_text(14, 17)
        mark("code")
        browser("wait", preview + " code")
        wait_until(field + ".textContent==='🚀 Тема урока 390'")
        click("#test-run")
        wait_until("document.querySelector('#notice').textContent.includes('сохрани черновик')")
        assert command("preview", slug=slug)["revision"] == 1
        draft["steps"][0]["text"] = message.replace("123", "390")
        browser("eval", field + ".scrollIntoView({block:'center'})")
        capture("funnel-format-mobile")
        click('#draft button[type="submit"]')
        browser("wait", "--text", "Черновик сохранён.")
        browser("record", "stop")
        browser("set", "viewport", "1440", "1000")
        open_draft("390")
        browser("eval", field + ".scrollIntoView({block:'center'})")
        capture("funnel-format-desktop")
        wait_until(
            "!document.querySelector('#draft-history').disabled && document.querySelector('#draft-history').value==='2'"
        )
        browser("network", "route", "**/api/v1/funnels", "--abort")
        try:
            browser("select", "#draft-history", "1")
            wait_until(
                "!document.querySelector('#draft-history').disabled && document.querySelector('#notice').textContent.length > 0"
            )
            assert browser("get", "value", "#draft-history") == "2"
            assert browser("get", "text", area) == "🚀 Тема урока 390"
        finally:
            browser("network", "unroute", "**/api/v1/funnels")
        browser("select", "#draft-history", "1")
        wait_until(field + ".textContent==='🚀 Тема урока 123'")
        browser("select", "#draft-history", "2")
        wait_until(field + ".textContent==='🚀 Тема урока 390'")

        draft["title"] = "Новая редакция цепочки"
        command("save", slug=slug, expectedRevision=2, draft=draft)
        click("#preview")
        wait_until(
            "document.querySelector('#notice').textContent.length > 0 || document.querySelector('#draft-result').textContent.includes('готова')"
        )
        assert "Черновик изменился" in browser("get", "text", "#notice")
        assert browser("get", "value", "#draft [name=title]") != draft["title"]
        select_text(3, 7)
        browser("press", "Control+i")
        browser("wait", area + " em")
        wait_until(field + ".textContent==='🚀 Тема урока 390'")


def mcp_save():
    with TemporaryDirectory() as directory:
        env = {**os.environ, "XDG_CONFIG_HOME": directory}
        fingerprint = subprocess.check_output(
            ["./author-mcp", "setup", status["project"]], text=True, env=env
        ).strip()
        expect(200, "delegation/connect", dict(fingerprint=fingerprint), author)

        def run(action, **fields):
            request = "funnel " + json.dumps(dict(action=action, slug=slug, **fields)) + "\n"
            return json.loads(
                subprocess.check_output(
                    ["node", "dist/tests/mcp-sdk-client.js"],
                    input=request,
                    text=True,
                    env=env,
                    timeout=60,
                )
            )

        try:
            saved = run("save", draft=draft, expectedRevision=0)
            assert saved["structuredContent"]["valid"]
            assert run("preview")["structuredContent"]["draft"] == draft
        finally:
            expect(200, "delegation/revoke", {}, author)
        assert run("preview")["isError"]


def welcome():
    receipt = next(updates)
    answer = update(user, "/start", update_id=receipt)
    assert answer["method"] == "sendMessage" and answer["kind"] == "message"
    assert answer["platform"] and "Войти через Telegram" in answer["text"] and "подтверди вход здесь" in answer["text"] and "Пробный урок" not in answer["text"]
    assert update(user, "/start", update_id=receipt)["kind"] == "ignored"
    assert (
        sql("SELECT count(*) FROM funnels.contact WHERE bot='controlled' AND id=:'u'", u=user)
        == "0"
    )
    assert (
        sql(
            """SELECT count(*) FROM identity.telegram_link WHERE bot='controlled' AND telegram_id=:'u'""",
            u=user,
        )
        == "0"
    )
    assert (
        sql(
            """SELECT count(*) FROM activity.event
      WHERE kind='delivery.delivered' AND objects->>'entryUpdate'=:'id'
      AND objects->>'kind'='service'""",
            id=receipt,
        )
        == "1"
    )


output(*role, "grant", data=email)
try:
    welcome()
    proof, token = begin("link", author)
    start(user, token)
    decide(user, proof)
    expect(200, "auth/telegram/complete", proof, author)
    mcp_save()
    browser_editor()
    view = command("preview", slug=slug)
    assert view["revision"] == 3
    assert view["draft"] == draft
    version = dict(slug=slug, expectedRevision=view["revision"])
    op = str(uuid4())
    command("test", operationId=op, **version)
    assert old_reservation() is None, (
        "A previous client claimed a file which requires guarded relay"
    )
    delivered(user, True)
    assert command("status", operationId=op)["deliveries"] == {"delivered": 3}
    published = command("publish", **version)
    command("entry", source=source, versionId=published["versionId"])
    update(user + 1, "/start f_" + source)
    delivered(user + 1, False)
    report_passed(
        156,
        "funnel-format.json",
        [
            "MCP сохранил оформленный шаг и прочитал ту же редакцию. После отзыва подключение отклонено.",
            "В браузере на 390 и 1440 пикселях проверены выделение после эмодзи, предпросмотр, отказ небезопасной ссылке, повторное открытие и редактирование без тегов.",
            "Пробу получил только автор. Кнопка предложения без метки, переход по второй кнопке сохранил ветку.",
            "В опубликованной цепочке сохранены эмодзи, выделение, ссылка с двумя параметрами, код, кнопки и исходная метка.",
            "Предыдущий протокол не забрал оформленное задание. Новый бот получил его из очереди один раз.",
        ],
    )
finally:
    output(*role, "revoke", data=email)
