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
    expect(200, "delegation/revoke", {}, author)
    agent(plan(1, 45000, 1), 401)
finally:
    output(*role, "revoke", data=email)
