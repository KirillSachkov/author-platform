"""Check the marked browser purchase on an owned light stand with a synthetic bank."""

from cabinet_fixture import publish_test_offer
from pathlib import Path
import json
import re
import subprocess
from urllib.parse import urlparse
from urllib.request import urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, status, web
from stand_browser import browser_command, capture_viewport, private_batch, reveal, wait_for_layout
from community_purchase import confirmed_marked_order
from course_return import complete_on_phone, bot_return, open_studied_lesson
from controlled_evidence import report_passed
from support_bank_fixture import notify, setup, wait

assert status["health"] == "ready" and "telegram" not in status["services"]
setup()
container = status["project"] + "-api-1"
evidence = Path(".evidence") / ("course-sale-browser-" + revision)
evidence.mkdir(parents=True, exist_ok=True)
email, author = account()
buyer_email = f"buyer-{uuid4().hex}@example.test"


def course(action, **fields):
    return expect(200, "courses", {"action": action, **fields}, author)[1]


def publish_course():
    course_id = course("create", title="Первый выпуск")["id"]
    material = course(
        "addLesson",
        courseId=course_id,
        version=1,
        title="Как устроен курс",
        text="Знакомство",
        publish=True,
    )["materialId"]
    lesson = f"/courses/{course_id}/lessons/{material}"
    course("publishProgramme", courseId=course_id, version=2)
    offer = publish_test_offer(
        {
            "title": "Первый выпуск",
            "amount": 38000,
            "parts": [
                {"kind": "course", "id": course_id, "title": "Первый выпуск", "days": None},
                {
                    "kind": "community",
                    "id": "00000000-0000-4000-8000-000000000039",
                    "title": "Практикум",
                    "days": 30,
                },
            ],
        },
        author,
    )["id"]
    source = "video_" + uuid4().hex[:10]
    return course_id, lesson, offer, source


def controlled(*args, event=None):
    return json.loads(
        output(
            "docker",
            "exec",
            "-i",
            "-e",
            "TELEGRAM_ACCOUNT_URL=" + web + "/account",
            container,
            "node",
            "dist/apps/telegram/controlled.js",
            *args,
            data=json.dumps(event) if event else None,
        )
    )


def funnel(action, **fields):
    return expect(200, "funnels", {"action": action, **fields}, author)[1]


def open_offer(offer, source):
    draft = {
        "title": "Первый выпуск",
        "material": {"title": "Памятка", "content": "Упражнение из ролика"},
        "first": "offer",
        "steps": [
            {"id": "offer", "text": "Продолжи с практикумом", "delaySeconds": 0, "offerId": offer}
        ],
    }
    saved = funnel("save", slug=source, expectedRevision=0, draft=draft)
    published = funnel("publish", slug=source, expectedRevision=saved["revision"])
    entry = funnel("entry", source=source, versionId=published["versionId"])
    assert urlparse(entry["botUrl"]).query == "start=f_" + source
    person = uuid4().int % 1_000_000_000 + 1
    assert (
        controlled(
            event={
                "update_id": person,
                "message": {
                    "chat": {"id": person, "type": "private"},
                    "from": {"id": person, "is_bot": False},
                    "text": "/start f_" + source,
                },
            }
        )["kind"]
        == "queued"
    )
    material = controlled("tick")
    assert (material["method"], material["chat"], material["document"]) == (
        "sendDocument",
        str(person),
        "Упражнение из ролика",
    )
    controlled(event={"update_id":person+1,"message":{"chat":{"id":person,"type":"private"},"from":{"id":person,"is_bot":False},"text":"/subscribe"}})
    message = controlled("tick")
    assert (message["method"], message["chat"]) == ("sendMessage", str(person))
    offer_url = message["offerUrl"]
    assert offer_url == web + "/offers/" + offer + "?source=" + source
    funnel("stop", versionId=published["versionId"])
    return person, offer_url


browser_args = browser_command("course-sale")
desktop_args = browser_command("course-sale-desktop")


def desktop(*args):
    return output(*desktop_args, *args)


def browser(*args):
    return output(*browser_args, *args)


def click(name):
    browser("find", "role", "button", "click", "--name", name)


def retry_payment():
    # The failed-payment form replaces the polling document. Wait for the
    # replacement and use the same explicit bank as for the original attempt.
    wait_for_layout(browser)
    browser("check", "form[data-order] [name=method][value=test]")
    browser("check", "form[data-order] [name=purchaseAcceptance]")
    assert evaluate("document.querySelector('[name=purchaseAcceptance]').checked") is True
    button = "form[data-order] button[type=submit]"
    reveal(browser, button, "Попробовать ещё раз")
    browser("focus", button)
    browser("press", "Enter")


def capture(name):
    dock_colors = {}
    # The reader starts with a light cabinet. Use the same theme event as the settings.
    browser(
        "eval", """document.dispatchEvent(new CustomEvent("cabinet-theme",{detail:"system"}))"""
    )
    for theme in ("light", "dark"):
        browser("set", "media", theme)
        browser("wait", "--fn", f"document.documentElement.dataset.scheme === '{theme}'")
        for width, height in ((390, 844), (1280, 900), (1440, 900)):
            browser("set", "viewport", str(width), str(height))
            wait_for_layout(browser)
            if name in ("payment", "order"):
                dock_colors[theme, width] = evaluate("""(() => {
                    const dock = document.querySelector('.cbar');
                    return [getComputedStyle(dock).backgroundColor, getComputedStyle(dock.querySelector('a')).color];
                })()""")
            capture_viewport(browser, evidence / f"{name}-{theme}-{width}.png", width, height)
    for width in (390, 1280, 1440):
        if dock_colors:
            light, dark = dock_colors["light", width], dock_colors["dark", width]
            assert light[0] != dark[0] and light[1] != dark[1], (name, width, light, dark)
    browser("set", "media", "light")
    browser("set", "viewport", "390", "844")
    browser("wait", "--fn", "document.documentElement.dataset.scheme === 'light'")


def buyer_message(subject):
    mailbox = status["mailboxUrl"] + "/api/v1/"
    with urlopen(mailbox + "messages") as response:
        messages = json.load(response)["messages"]
    message = next(
        (
            msg
            for msg in messages
            if msg["Subject"] == subject
            and any(address["Address"] == buyer_email for address in msg["To"])
        ),
        None,
    )
    if message:
        with urlopen(mailbox + "message/" + message["ID"]) as response:
            return message["ID"], json.load(response)["Text"]


def code_for_buyer(previous=None):
    letter = buyer_message("Код входа в кабинет")
    if letter and letter[0] != previous:
        return re.search(r"\b\d{6}\b", letter[1]).group()


def evaluate(expression):
    return json.loads(browser("eval", expression, "--json"))["data"]["result"]


def current_orders():
    # The browser creates the order. Read its identity through the buyer's history.
    return evaluate("fetch('/api/v1/commerce/orders').then(r=>r.json())")


def payment_on_form():
    url = urlparse(browser("get", "url"))
    assert url.hostname == "bank.example.test" and url.path.startswith("/form/")
    attempt, reference = url.path.split("/")[-2:]
    return {"connection": "test", "attempt": attempt, "reference": reference, "amount": 38000}


try:
    output(
        "docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email
    )
    course_id, lesson, offer, source = publish_course()
    person, offer_url = open_offer(offer, source)
    browser("set", "media", "light")
    browser("set", "viewport", "390", "844")
    browser("open", offer_url)
    browser("network", "route", "https://bank.example.test/**", "--body", '{"synthetic":true}')
    browser("wait", "--text", "навсегда")
    browser("wait", "--text", "30 дней")
    # A guest signs in on the page of the offer. Nothing is asked or paid before that.
    browser("wait", "#telegram-login:not([disabled])")
    assert evaluate("!document.querySelector('form[data-offer]')") is True
    capture("payment")
    browser("click", "#email-login")
    browser("wait", "#email")
    capture("auth")
    browser("fill", "#email", buyer_email)
    click("Получить код")
    browser("wait", "--text", "Введи код")
    private_batch(browser_args, [["fill", "#code", wait(code_for_buyer)]])
    browser("wait", "form[data-offer]")
    assert browser("get", "url") == offer_url
    wait_for_layout(browser)
    assert evaluate("document.querySelector('[name=purchaseAcceptance]').checked") is False
    assert browser("get", "value", "[name=receiptContact]") == buyer_email
    buyer_id = evaluate("fetch('/api/v1/account').then(r=>r.json()).then(x=>x.accountId)")
    browser("check", "form[data-offer] [name=method][value=test]")
    browser("check", "[name=purchaseAcceptance]")
    assert evaluate("document.querySelector('[name=purchaseAcceptance]').checked") is True
    assert evaluate("document.querySelector('form[data-offer] [name=method]:checked').value") == "test"
    reveal(browser, "form[data-offer] .v4")
    browser("focus", "form[data-offer] .v4")
    browser("press", "Enter")
    browser("wait", "--url", "https://bank.example.test/form/**")
    payment = payment_on_form()
    browser("open", web + "/orders")
    orders = current_orders()
    assert len(orders) == 1 and orders[0]["state"] == "awaiting"
    order = orders[0]["id"]
    returning = web + "/orders/" + order + "?return=payment"
    browser("open", returning)
    browser("wait", "--text", "Проверяем оплату")
    # The bank has confirmed nothing: the order offers the way back.
    browser("wait", "--text", "Оплата не завершена")
    # One button leads back to the same bank form.
    assert evaluate("document.querySelectorAll('form[data-order] :is([type=checkbox],select)').length") == 0
    reveal(browser, "form[data-resume] button[type=submit]", "Продолжить оплату")
    browser("click", "form[data-resume] button[type=submit]")
    browser("wait", "--url", "https://bank.example.test/form/**")
    assert payment_on_form() == payment
    browser("open", returning)
    browser("wait", "--text", "Проверяем оплату")
    assert notify(payment, state="failed") == (200, "OK")
    browser("wait", "--text", "Попробовать ещё раз")
    edition = json.loads(
        (Path(__file__).parents[1] / "tools/scenarios/purchase-terms.json").read_text()
    )
    edition["terms"].update(
        baseAmount=38000,
        materialsAmount=19000,
        supportAmount=19000,
        text="Синтетическая редакция 2 для проверки повтора.",
        url="https://example.test/legal/purchase/v2",
        summary="В тестовом предложении помощь по курсу доступна три календарных месяца после подтверждения оплаты.",
        label="Принимаю тестовую редакцию 2",
    )
    expect(
        200,
        f"commerce/offers/{offer}/purchase-terms",
        dict(edition=2, terms=edition["terms"]),
        author,
    )
    retry_payment()
    browser("wait", "--fn", "location.search === '?terms=changed'")
    browser("wait", "--text", "Условия заказа обновились")
    browser("wait", "--text", "три календарных месяца")
    assert evaluate("document.querySelector('[name=purchaseAcceptance]').checked") is False
    capture("terms-changed")
    retry_payment()
    browser("wait", "--url", "https://bank.example.test/form/**")
    retry = payment_on_form()
    assert retry["attempt"] != payment["attempt"]
    browser("open", returning)
    assert notify(retry) == notify(retry) == (200, "OK")
    browser("wait", "--text", "Открываем доступ")
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        "import { processPurchases } from './dist/apps/server/purchases.js'; await processPurchases();",
    )
    browser("wait", "--url", web + "/courses/" + course_id + "?published=1")
    browser("wait", "--text", "Как устроен курс")
    browser("wait", "--text", "Подключить")
    confirmed_marked_order(author, buyer_id, source, offer, order)
    complete_on_phone(browser, lesson, evidence)
    browser("open", web + "/orders/" + order)
    reveal(browser, ".order-details > summary")
    browser("click", ".order-details > summary")
    browser("wait", "--text", "Чек формируется")
    assert notify(
        retry,
        state="receipt",
        receipt={
            "kind": "payment",
            "status": "issued",
            "id": "synthetic-67",
            "url": None,
        },
    ) == (200, "OK")
    browser("reload")
    reveal(browser, ".order-details > summary")
    browser("click", ".order-details > summary")
    browser("wait", "--text", "Чек готов")
    records = current_orders()
    assert len(records) == 1 and records[0]["payments"] == 1 and records[0]["receipt"] == "issued"
    capture("order")
    # The bot's actual offer link and the email order link are portable to a clean browser.
    desktop("set", "viewport", "1440", "900")
    desktop("open", offer_url)
    desktop("wait", "--text", "30 дней")
    assert desktop("get", "url") == offer_url
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        "import { processPurchases } from './dist/apps/server/purchases.js'; await processPurchases();",
    )
    _, letter = wait(lambda: buyer_message("Покупка доступна"))
    order_url = re.search(r"https?://[^\s]+", letter).group()
    assert order_url == web + "/orders/" + order
    desktop("open", order_url)
    desktop("find", "role", "link", "click", "--name", "Войти в кабинет")
    # The Telegram button opens once the page's script has bound every button. A click before
    # that is lost, and the link «Получить код по почте» then answers to «Получить код».
    desktop("wait", "#telegram-login:not([disabled])")
    desktop("click", "#email-login")
    desktop("wait", "#email")
    previous, _ = buyer_message("Код входа в кабинет")
    desktop("fill", "#email", buyer_email)
    desktop("find", "role", "button", "click", "--name", "Получить код")
    desktop("wait", "--text", "Введи код")
    private_batch(desktop_args, [["fill", "#code", wait(lambda: code_for_buyer(previous))]])
    open_studied_lesson(
        desktop, course_id, lesson, evidence, "mail", order=order_url, buyer=buyer_id
    )
    bot_return(browser, desktop, person, buyer_id, order_url, course_id, lesson, evidence)
    result = {
        "revision": revision,
        "botOfferOpenedOnSecondBrowser": True,
        "controlledBotReturn": True,
        "sharedLessonCompletion": True,
        "completionComparedWithStorageAndApi": True,
        "offlineRetry": True,
        "pendingCompletion": True,
        "keyboardConfirmation": True,
        "physicalDevices": False,
        "mailOrderReopenedAfterSignInOnSecondBrowser": True,
        "provider": "controlled",
        "browserCreatedOrder": True,
        "markedOfferAfterSignIn": True,
        "oneSaleAfterReplay": True,
        "receiptInHistory": True,
    }
    (evidence / "result.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))
finally:
    for args in (browser_args, desktop_args):
        subprocess.run([*args, "close"], check=False, capture_output=True)
    output(
        "docker",
        "exec",
        "-i",
        container,
        "node",
        "dist/apps/server/author.js",
        "revoke",
        data=email,
    )

report_passed(
    70,
    "course-release.json",
    [
        "В двух браузерах открылась ссылка из тестового бота. Покупатель повторно принял изменившиеся условия после отказа банка.",
        "Повтор подтверждения оставил один платёж, чек доступен в истории.",
        "После обрыва сети ученик повторил отметку с клавиатуры. До ответа кнопки недоступны, после успеха прежняя ошибка исчезла.",
        "После входа из письма и через личный чат проверены тот же заказ, адрес программы и урок. Отметка покупателя совпала в базе, API и кабинете. Физические устройства и внешние сервисы требуют отдельной проверки.",
    ],
    channel="browser",
)
