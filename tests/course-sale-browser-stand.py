"""Check the marked browser purchase on an owned light stand with a synthetic bank."""
from pathlib import Path
import json
import re
import subprocess
from urllib.parse import urlparse
from urllib.request import urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, status, web
from community_purchase import confirmed_marked_order
from support_bank_fixture import notify, setup, wait

assert status["health"] == "ready" and "telegram" not in status["services"]
setup()
container = status["project"] + "-api-1"
evidence = Path(".evidence") / ("course-sale-browser-" + revision)
evidence.mkdir(parents=True, exist_ok=True)
email, author = account()
buyer_email = f"buyer-{uuid4().hex}@example.test"
output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email)

def course(action, **fields):
    return expect(200, "courses", {"action": action, **fields}, author)[1]

course_id = course("create", title="Первый выпуск")["id"]
course("addLesson", courseId=course_id, version=1, title="Как устроен курс", text="Знакомство", publish=True)
course("publishProgramme", courseId=course_id, version=2)
offer = expect(200, "commerce/offers", {"title": "Первый выпуск", "amount": 38000, "parts": [
    {"kind": "course", "id": course_id, "title": "Первый выпуск", "days": None},
    {"kind": "community", "id": "00000000-0000-4000-8000-000000000039", "title": "Практикум", "days": 30}
]}, author)[1]["id"]
source = "video_" + uuid4().hex[:10]

def controlled(*args, event=None):
    return json.loads(output("docker", "exec", "-i", "-e", "TELEGRAM_ACCOUNT_URL=" + web + "/account",
                             container, "node", "dist/apps/telegram/controlled.js", *args,
                             data=json.dumps(event) if event else None))

def funnel(action, **fields):
    return expect(200, "funnels", {"action": action, **fields}, author)[1]

draft = {"title": "Первый выпуск", "material": {"title": "Памятка", "content": "Упражнение из ролика"},
         "first": "offer", "steps": [{"id": "offer", "text": "Продолжи с практикумом", "delaySeconds": 0, "offerId": offer}]}
saved = funnel("save", slug=source, expectedRevision=0, draft=draft)
published = funnel("publish", slug=source, expectedRevision=saved["revision"])
entry = funnel("entry", source=source, versionId=published["versionId"])
assert urlparse(entry["botUrl"]).query == "start=f_" + source
person = uuid4().int % 1_000_000_000 + 1
assert controlled(event={"update_id": person, "message": {"chat": {"id": person, "type": "private"},
                  "from": {"id": person, "is_bot": False}, "text": "/start f_" + source}})["kind"] == "queued"
assert controlled("tick")["document"] == "Упражнение из ролика"
offer_url = controlled("tick")["offerUrl"]
assert offer_url == web + "/offers/" + offer + "?source=" + source
funnel("stop", versionId=published["versionId"])

session = output("agent-browser", "session", "id", "--scope", "worktree", "--prefix", "course-sale")
browser_args = ["agent-browser", "--namespace", "kirill-agents", "--session", session]

def browser(*args):
    return output(*browser_args, *args)

def click(name):
    browser("find", "role", "button", "click", "--name", name)

def capture(name):
    for width, height in ((390, 844), (1280, 900), (1440, 900)):
        browser("set", "viewport", str(width), str(height))
        browser("screenshot", str((evidence / f"{name}-{width}.png").resolve()))

def code_for_buyer():
    mailbox = status["mailboxUrl"] + "/api/v1/"
    with urlopen(mailbox + "messages") as response:
        messages = json.load(response)["messages"]
    message = next((msg for msg in messages if msg["Subject"] == "Код входа в кабинет"
                   and any(address["Address"] == buyer_email for address in msg["To"])), None)
    if message:
        with urlopen(mailbox + "message/" + message["ID"]) as response:
            return re.search(r"\b\d{6}\b", json.load(response)["Text"]).group()

def current_order():
    # The browser creates the order. The synthetic bank's reply supplies the attempt
    # and reference, while the buyer's public history identifies that same order.
    return json.loads(browser("eval", "fetch('/api/v1/commerce/orders').then(r=>r.json()).then(JSON.stringify)"))

def payment_on_form(order):
    url = urlparse(browser("get", "url"))
    assert url.hostname == "bank.example.test" and url.path.startswith("/form/")
    attempt, reference = url.path.split("/")[-2:]
    return {"connection": "test", "attempt": attempt, "reference": reference, "amount": 38000, "order": order}

try:
    browser("set", "media", "light")
    browser("set", "viewport", "390", "844")
    browser("open", offer_url)
    browser("network", "route", "https://bank.example.test/**", "--body", '{"synthetic":true}')
    browser("wait", "--text", "бессрочно")
    capture("payment-light")
    click("Перейти к оплате")
    browser("wait", "--text", "Получить код")
    capture("auth-light")
    browser("fill", "#email", buyer_email)
    click("Получить код")
    browser("wait", "--text", "Введи код из письма")
    browser("fill", "#code", wait(code_for_buyer))
    click("Войти")
    browser("wait", "--url", offer_url)
    buyer_id = browser("eval", "fetch('/api/v1/account').then(r=>r.json()).then(x=>x.accountId)")
    browser("select", "form[data-offer] select", "test")
    click("Перейти к оплате")
    browser("wait", "--url", "https://bank.example.test/form/**")
    browser("open", web + "/orders")
    orders = current_order()
    assert len(orders) == 1 and orders[0]["state"] == "awaiting"
    order = orders[0]["id"]
    # Reopen the same pending form to get the tracked payment reference.
    browser("open", web + "/orders/" + order + "?return=payment")
    browser("select", "form[data-order] select", "test")
    click("Перейти к оплате")
    browser("wait", "--url", "https://bank.example.test/form/**")
    payment = payment_on_form(order)
    returning = web + "/orders/" + order + "?return=payment"
    browser("open", returning)
    browser("wait", "--text", "Ожидает оплаты")
    assert notify(payment, state="failed") == (200, "OK")
    browser("wait", "--text", "Попробовать ещё раз")
    browser("select", "form[data-order] select", "test")
    click("Попробовать ещё раз")
    browser("wait", "--url", "https://bank.example.test/form/**")
    retry = payment_on_form(order)
    assert retry["attempt"] != payment["attempt"]
    browser("open", returning)
    assert notify(retry) == notify(retry) == (200, "OK")
    browser("wait", "--text", "Оплачен, выдача в очереди")
    output("docker", "exec", container, "node", "--input-type=module", "-e",
           "import { processPurchases } from './dist/apps/server/modules/commerce/index.js'; await processPurchases();")
    browser("wait", "--url", web + "/courses/" + course_id + "?published=1")
    browser("wait", "--text", "Как устроен курс")
    browser("wait", "--text", "Подключить Telegram")
    confirmed_marked_order(author, buyer_id, source, offer, order)
    browser("open", web + "/orders/" + order)
    browser("wait", "--text", "Чек формируется")
    assert notify(retry, state="receipt", receipt={
        "kind": "payment", "status": "issued", "id": "synthetic-67", "url": None,
    }) == (200, "OK")
    browser("reload")
    browser("wait", "--text", "Чек готов")
    records = current_order()
    assert len(records) == 1 and records[0]["payments"] == 1 and records[0]["receipt"] == "issued"
    capture("order-light")
    browser("set", "media", "dark")
    capture("order-dark")
    result = {"revision": revision, "provider": "controlled", "browserCreatedOrder": True,
              "markedOfferAfterSignIn": True, "oneSaleAfterReplay": True, "receiptInHistory": True}
    (evidence / "result.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))
finally:
    subprocess.run([*browser_args, "close"], check=False, capture_output=True)
    output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "revoke", data=email)
