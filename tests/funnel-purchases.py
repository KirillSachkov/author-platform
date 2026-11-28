"""Exercise purchase suppression through the bot and signed payment HTTP endpoints.

Run against a disposable migrated PostgreSQL database and API using their PG*
settings, TEST_BANK_SECRET and TELEGRAM_INTERNAL_SECRET. No worker is needed.
"""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from hmac import new as hmac
from itertools import count
import json
import os
import subprocess
from time import monotonic, sleep
from urllib.request import Request, urlopen
from uuid import uuid4

api = os.environ["API_URL"]
bot = os.environ.get("TELEGRAM_BOT_ID", "controlled")
headers = {"Authorization": "Bearer " + os.environ["TELEGRAM_INTERNAL_SECRET"]}
bot_path = "/api/v1/internal/funnels/"
offer, other_offer = str(uuid4()), str(uuid4())
updates = count()
account = "funnel-purchases-" + offer
contact, other_contact = "39001", "39002"


def sql(statement):
    return subprocess.check_output(
        ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", statement], text=True
    ).strip()


def post(path, data, extra=None):
    with urlopen(Request(api + path, json.dumps(data).encode(), {
        "Content-Type": "application/json", **(extra or {})
    }), timeout=10) as response:
        return response.read()


def bot_request(route, **data):
    return json.loads(post(bot_path + route, data, headers))


def publish(steps):
    version = str(uuid4())
    source = "test_" + version[:8]
    draft = json.dumps({"title": "Тестовая цепочка",
                        "material": {"title": "Памятка", "content": "Материал"},
                        "first": steps[0]["id"], "steps": steps})
    sql(f"""
      INSERT INTO funnels.draft VALUES ('{source}', 1, '{draft}');
      INSERT INTO funnels.version(id, slug, revision, content)
        VALUES ('{version}', '{source}', 1, '{draft}');
      INSERT INTO funnels.source VALUES ('{source}', '{version}');
    """)
    return source


def enter(source, recipient):
    bot_request("event", action="entry", updateId=next(updates), telegramId=recipient, source=source)
    file = bot_request("reserve")
    assert file["chat"] == recipient and file["document"] == "Материал", file
    bot_request("ack", id=file["id"], outcome="delivered")


def step(id, label, *, target=None, next_step=None):
    result = {"id": id, "text": label, "delaySeconds": 0}
    if target:
        result["offerId"] = target
    if next_step:
        result["next"] = next_step
    return result


def attempt(target):
    order, payment = str(uuid4()), str(uuid4())
    sql(f"""
      INSERT INTO commerce_orders (id, account_id, email, offer_id, title, amount, currency, parts)
        VALUES ('{order}', '{account}', 'buyer@example.test', '{target}', 'Тест', 100, 'RUB', '[]');
      INSERT INTO commerce_attempts(id, order_id, connection, method)
        VALUES ('{payment}', '{order}', 'test', 'test-once');
    """)
    return payment


def notify(payment, state):
    data = dict(id=payment, reference=payment, amount=100, currency="RUB", state=state)
    signature = hmac(os.environ["TEST_BANK_SECRET"].encode(), json.dumps(data).encode(), sha256).hexdigest()
    assert post("/integrations/payments/test", data, {"X-Payment-Signature": signature}) == b"OK"


def deliver(text, recipient=contact):
    while job := bot_request("reserve"):
        result = dispatch(job)
        if result == "suppressed":
            continue
        assert (job["text"], job["chat"]) == (text, recipient), job
        assert result in ("send", "delivered"), result
        if result == "send":
            bot_request("ack", id=job["id"], outcome="delivered")
        return
    raise AssertionError("Expected delivery: " + text)


def dispatch(job):
    return bot_request("dispatch", id=job["id"], controlledOutcome="delivered")


sql(f"""
  INSERT INTO identity."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
    VALUES ('{account}', 'Тест', 'buyer@example.test', true, now(), now());
  INSERT INTO identity.telegram_link VALUES ('{account}', '{contact}', '{bot}');
""")
payment = attempt(offer)
notify(payment, "authorized")
target = publish([step("target", "Целевое напоминание", target=offer)])
enter(target, contact)
deliver("Целевое напоминание")

chain = publish([
    step("target", "Уже купленное предложение", target=offer, next_step="other"),
    step("other", "Другое предложение", target=other_offer, next_step="plain"),
    step("plain", "Сообщение без предложения"),
])
enter(chain, contact)
reserved = bot_request("reserve")
assert reserved["text"] == "Уже купленное предложение", reserved
notify(payment, "paid")
assert dispatch(reserved) == "suppressed"
deliver("Другое предложение")
deliver("Сообщение без предложения")
assert bot_request("reserve") is None
print("purchase suppression: OK")
