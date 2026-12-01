"""Synthetic bank and order helpers for the owned full stand."""

from hashlib import sha256
import hmac
import json
import os
from pathlib import Path
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import publish_test_offer, accepted_purchase
from identity_fixture import expect, output, status, web

container = status["project"] + "-api-1"
profile = {}
ready = ["docker", "exec", container, "node", "-e",
         "fetch('http://127.0.0.1:9866/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]


def wait(check):
    for _ in range(120):
        value = check()
        if value:
            return value
        time.sleep(.25)
    raise AssertionError("Timed out waiting for " + check.__name__)


def setup(profile_path=None):
    """Start the shared synthetic bank once in this stand's API container."""
    profile.update(line.split("=", 1) for line in
                   Path(profile_path or os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
    assert profile["TBANK_URL"] == "http://api:9866/v2"
    assert profile["TEST_BANK_URL"] == "http://api:9866/test"
    assert profile["TBANK_TERMINAL"] == "synthetic36"
    if subprocess.run(ready, capture_output=True).returncode:
        fixture = Path(__file__).with_name("commerce-bank-fixture.mjs").read_text()
        output("docker", "exec", "-i", container, "sh", "-c", "cat > /tmp/bank-fixture.mjs", data=fixture)
        output("docker", "exec", "-d", "--env-file", profile_path or os.environ["STAND_BANK_CONFIG_FILE"], container, "node", "/tmp/bank-fixture.mjs")
    wait(lambda: subprocess.run(ready, capture_output=True).returncode == 0)


def notify(payment, tbank_status="CONFIRMED", **fields):
    """Post a signed notification, optionally overriding top-level fields."""
    connection = payment["connection"]
    headers = {"Content-Type": "application/json"}
    if connection == "tbank":
        body = dict(OrderId=payment["attempt"], Amount=payment["amount"],
                    PaymentId=payment["reference"], TerminalKey=profile["TBANK_TERMINAL"],
                    Success=True, Status=tbank_status, ErrorCode="0")
        body.update(fields)
        signed = {**body, "Password": profile["TBANK_PASSWORD"]}
        values = "".join(str(signed[k]).lower() if isinstance(signed[k], bool) else str(signed[k])
                         for k in sorted(signed) if not isinstance(signed[k], (dict, list)) and signed[k] is not None)
        body["Token"] = sha256(values.encode()).hexdigest()
        path = "/billing/tbank/notification"
    else:
        body = dict(id=payment["attempt"], reference=payment["reference"],
                    amount=payment["amount"], currency="RUB", state="paid")
        body.update(fields)
        path = "/integrations/payments/test"
    data = json.dumps(body).encode()
    if connection == "test":
        headers["X-Payment-Signature"] = hmac.new(profile["TEST_BANK_SECRET"].encode(), data, sha256).hexdigest()
    try:
        response = urlopen(Request(web + path, data=data, headers=headers), timeout=10)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.read().decode()


def attempt(buyer, order, amount, connection):
    _, payment = expect(200, "commerce/attempts", dict(order=order, connection=connection, **accepted_purchase(order, buyer)), buyer)
    attempt_id, reference = payment["url"].split("/")[-2:]
    return dict(order=order, attempt=attempt_id, reference=reference, amount=amount, connection=connection)


def checkout(author, buyer, course, amount, connection="test", *, communities=(), additional_course=None):
    offer = publish_test_offer(
                      dict(title="Практика поддержки", amount=amount,
                           parts=[dict(kind="course", title="Курс", id=course, days=None),
                                  *([dict(kind="course",title="Отдельный курс",id=additional_course,days=None)] if additional_course else []),
                                  *(dict(kind="community",title="Практикум",id=target,days=None) for target in communities)]), author)
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer["id"]), buyer)
    return attempt(buyer, order, amount, connection)


def order_row(buyer, order):
    return next(row for row in expect(200, "commerce/orders", session=buyer)[1] if row["id"] == order)


def purchase(author, buyer, course, amount, connection="test", *, communities=(), additional_course=None):
    """Pay and wait for issuance. Return order, attempt, reference, amount and connection."""
    payment = checkout(author, buyer, course, amount, connection, communities=communities, additional_course=additional_course)
    assert notify(payment) == (200, "OK")
    wait(lambda: order_row(buyer, payment["order"])["issued"])
    return payment
