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

        def open_draft(code):
            login(author, "/author/funnels")
            wait_until(f"document.querySelector('#drafts option[value={slug}]') !== null")
            browser("select", "#drafts", slug)
            browser("wait", preview + " strong")
            wait_until(field + ".value === " + json.dumps(message.replace("123", code)))
            assert browser("get", "text", preview) == "🚀 Тема урока " + code
            assert browser("get", "attr", preview + " a", "href") == "https://example.test/?a=1&b=2"
            assert browser("get", "text", preview + " code") == code

        browser("set", "viewport", "390", "844")
        open_draft("123")
        browser("fill", area, "&lt;")
        browser("eval", field + ".setSelectionRange(1,3)")
        click(step + "[data-toolbar] button:first-child")
        assert browser("get", "value", area) == "&lt;", "Do not split an encoded character"
        browser("fill", area, "<pre>" + "слово" * 60 + "</pre>")
        browser("wait", preview + " pre")
        assert browser("eval", "document.documentElement.scrollWidth <= innerWidth") == "true", (
            "Long code overflows mobile"
        )
        browser("fill", area, message)
        browser("wait", preview + " a")
        assert (
            browser(
                "eval",
                "getComputedStyle(document.querySelector('[data-proof] a')).textDecorationLine.includes('underline')",
            )
            == "true"
        ), "Preview link is indistinguishable"
        browser("record", "start", str((proof / "funnel-format.webm").resolve()))
        browser("fill", area, "🚀 Тема")
        browser("eval", field + ".setSelectionRange(3,7)")
        browser(
            "eval",
            """window.prompt = () => 'https://example.test/">1</a><b>другой</b><a href="https://example.test/'""",
        )
        click(step + "[data-toolbar] button:last-child")
        wait_until("document.querySelector('#notice').textContent.includes('адрес ссылки')")
        wait_until(field + ".value === '🚀 Тема'")
        browser("eval", field + ".setSelectionRange(3,7)")
        click(step + "[data-toolbar] button:first-child")
        browser("wait", preview + " strong")
        wait_until(field + ".value === '🚀 <b>Тема</b>'")
        browser("fill", area, message[:-7])
        wait_until("!" + field + ".checkValidity()")
        assert "Проверь" in browser("get", "text", preview)
        click('#draft button[type="submit"]')
        wait_until("document.activeElement === " + field)
        assert command("preview", slug=slug)["revision"] == 1
        draft["steps"][0]["text"] = message.replace("123", "390")
        browser("fill", area, draft["steps"][0]["text"])
        browser("wait", preview + " code")
        wait_until(field + ".checkValidity()")
        browser(
            "eval",
            "document.querySelector("
            + json.dumps(step + "[data-style-tools]")
            + ").scrollIntoView({block:'center'})",
        )
        capture("funnel-format-mobile")
        click('#draft button[type="submit"]')
        browser("wait", "--text", "Черновик сохранён.")
        browser("record", "stop")
        browser("set", "viewport", "1440", "1000")
        open_draft("390")
        browser(
            "eval",
            "document.querySelector("
            + json.dumps(step + "[data-style-tools]")
            + ").scrollIntoView({block:'center'})",
        )
        capture("funnel-format-desktop")
        click(step + "[data-rich]")
        wait_until("document.querySelector(" + json.dumps(step + "[data-style-tools]") + ").hidden")
        wait_until(field + ".value === " + json.dumps(draft["steps"][0]["text"]))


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


output(*role, "grant", data=email)
try:
    proof, token = begin("link", author)
    start(user, token)
    decide(user, proof)
    expect(200, "auth/telegram/complete", proof, author)
    mcp_save()
    browser_editor()
    view = command("preview", slug=slug)
    assert view["revision"] == 2
    assert view["draft"] == draft
    version = dict(slug=slug, expectedRevision=view["revision"])
    op = str(uuid4())
    command("test", operationId=op, **version)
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
            "В браузере на 390 и 1440 пикселях проверены выделение после эмодзи, предпросмотр, отказ лишним тегам из поля ссылки, повторное открытие и обычный режим.",
            "Пробу получил только автор. Кнопка предложения без метки, переход по второй кнопке сохранил ветку.",
            "В опубликованной цепочке сохранены эмодзи, выделение, ссылка с двумя параметрами, код, кнопки и исходная метка.",
            "Предыдущий протокол не забрал оформленное задание. Новый бот получил его из очереди один раз.",
        ],
    )
finally:
    output(*role, "revoke", data=email)
