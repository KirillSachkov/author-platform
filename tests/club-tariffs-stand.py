"""Public club checkout against an isolated bank. Run with the commerce profile."""
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import secrets
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web
from support_bank_fixture import container, setup, notify, wait

setup()
email, author = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
token = secrets.token_urlsafe(32)
path = "commerce/tariffs"
checks = []


def agent(command, code=200):
    req = Request(web + "/api/v1/" + path, data=json.dumps(command).encode(),
                  headers={"Content-Type": "application/json", "Origin": web, "Authorization": "Bearer " + token})
    try:
        response = urlopen(req)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (response.status, code)
        return json.load(response)


def call(route, buyer, body=None):
    return expect(200, "commerce/" + route, body, buyer)[1]


def plan(months, amount, periods):
    return dict(id=str(uuid4()), amount=amount, months=months, recurring=True,
                discount=dict(regularAmount=65000, periods=periods), notify=False)


def checkout(buyer, tariff, next_amount):
    offer = tariff["id"]
    quote = call("offers/" + offer, buyer)["offers"][0]
    assert quote["methods"] == ["tbank"]
    assert quote["amount"] == tariff["amount"] and quote["nextAmount"] == next_amount
    assert quote["nextDate"] == quote["clubExpiry"][:10]
    order = str(uuid4())
    call("orders", buyer, dict(id=order, offer=offer))
    consent = dict(mode="recurring-card", offer=offer, amount=next_amount, nextDate=quote["nextDate"])
    body = dict(order=order, connection="tbank", consent=consent)
    expect(409, "commerce/attempts", dict(body, consent=dict(consent, amount=1)), buyer)
    attempt, ref = call("attempts", buyer, body)["url"].split("/")[-2:]
    payment = dict(attempt=attempt, reference=ref, amount=tariff["amount"], connection="tbank")
    for _ in range(2):
        assert notify(payment, RebillId=ref) == (200, "OK")
    sub = call("subscription", buyer)
    assert sub["id"] == attempt and sub["state"] == "active" and sub["amount"] == next_amount
    assert sub["next_due"][:10] == quote["nextDate"]
    return attempt


def workers():
    script = """const {processPurchases} = await import('./dist/apps/server/modules/commerce/index.js');
      await Promise.all([processPurchases(),processPurchases()]);
      await processPurchases();"""
    output("docker", "exec", container, "node", "--input-type=module", "-e", script)


def renew(parent, amount):
    sql("UPDATE commerce_club_consents SET next_due=now()-interval '1 second' WHERE parent_attempt=:'p'", p=parent)
    workers()
    row = wait(lambda: sql("""SELECT r.attempt_id FROM commerce_club_renewals r
        JOIN commerce_attempts a ON a.id=r.attempt_id JOIN commerce_orders o ON o.id=a.order_id
        WHERE parent_attempt=:'p' ORDER BY due DESC LIMIT 1""", p=parent))
    events = output("docker", "exec", container, "cat", "/tmp/renewal-" + row + ".jsonl")
    assert [json.loads(e)["amount"] for e in events.splitlines() if json.loads(e)["action"] == "charge"] == [amount]
    return row


output(*role, "grant", data=email)
try:
    expect(200, "delegation/connect", dict(fingerprint=sha256(token.encode()).hexdigest()), author)
    _, buyer = account()
    half = plan(6, 47000, 2)
    expect(403, path, half, buyer)
    assert agent(half) == {"id": half["id"]}
    assert agent(half) == {"id": half["id"]}
    expect(409, path, dict(half, amount=40000), author)
    parent = checkout(buyer, half, 47000)
    checks.append("Два подтверждения одной оплаты за полгода. Следующий платёж 470 ₽.")
    agent(plan(6, 48000, None))
    assert call("subscription", buyer)["amount"] == 47000
    renewal = renew(parent, 47000)
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'r'", r=renewal) == "1"
    assert call("subscription", buyer)["amount"] == 65000
    renew(parent, 65000)
    checks.append("После двух платежей по 470 ₽ банк списал 650 ₽ один раз, несмотря на новую цену в каталоге.")
    change = dict(plan(6, 52000, 1), notify=True)
    expect(200, path, change, author)
    before = call("subscription", buyer)
    assert before["amount"] == 65000 and before["proposal"] == change
    with urlopen(Request(web + "/club", headers={"Cookie": buyer})) as page:
        assert "Принять новые условия" in page.read().decode()
    acceptance = dict(id=parent, offer=change["id"], due=before["next_due"])
    expect(409, "commerce/subscription/accept", acceptance, author)
    for _ in range(2):
        call("subscription/accept", buyer, acceptance)
    assert call("subscription", buyer)["amount"] == 52000
    renew(parent, 52000)
    assert call("subscription", buyer)["amount"] == 65000
    checks.append("Участник получил предложение в кабинете и подтвердил новый график. Льготная цена действовала один раз.")
    expect(200, "delegation/revoke", {}, author)
    agent(plan(1, 45000, 1), 401)
finally:
    output(*role, "revoke", data=email)
