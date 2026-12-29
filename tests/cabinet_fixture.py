"""Synthetic sessions on a task-owned stand with local email."""
from http.cookies import SimpleCookie
from itertools import count
from pathlib import Path
import os
import json
import re
import secrets
import subprocess
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

def output(*args, data=None):
    return subprocess.check_output(args, input=data, text=True).strip()

status = json.loads(output("./stand", "status", *(["--light"] if os.getenv("TEST_LIGHT_STAND") == "1" else [])))
revision = output("git", "rev-parse", "HEAD")
assert status["owned"] and status["revision"] == revision and status["health"] == "ready"
assert status["mailMode"] == "local"
web = status["url"]
bot = status["project"] + ("-api-1" if os.getenv("TEST_LIGHT_STAND") == "1" else "-telegram-1")
db = status["project"] + "-postgres-1"
def api(path, body=None, session=None, agent=None):
    headers = {"Content-Type": "application/json", "Origin": web}
    if session:
        headers["Cookie"] = session
    if agent:
        headers["User-Agent"] = agent
    req = Request(web + "/api/v1/" + path, headers=headers,
                  data=json.dumps(body).encode() if body is not None else None)
    try:
        response = urlopen(req, timeout=15)
    except HTTPError as err:
        response = err
    with response:
        return response.status, response.headers, json.load(response)

def expect(code, path, body=None, session=None, agent=None):
    actual, headers, result = api(path, body, session, agent)
    assert actual == code, (path, actual, code, result.get("error"))
    return headers, result

def report(session, action, **fields):
    """A report of the CRM. The site does not pass it on, so the API answers it directly."""
    script = """const [cookie,body]=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
fetch("http://127.0.0.1:8080/api/v1/crm",{method:"POST",headers:{cookie,"Content-Type":"application/json"},body})
  .then(async r=>{if(!r.ok)throw Error("CRM "+r.status);console.log(await r.text())})"""
    return json.loads(output("docker", "exec", "-i", status["project"] + "-api-1", "node", "-e", script,
                             data=json.dumps([session, json.dumps({"action": action, **fields})])))

def publish_sample_course(author, title):
    course = expect(200, "courses", dict(action="create", title=title), author)[1]["id"]
    expect(200, "courses", dict(action="addLesson", courseId=course, version=1,
                                title="Упражнение", text="Тест", publish=True), author)
    expect(200, "courses", dict(action="publishProgramme", courseId=course, version=2), author)
    return course

def publish_test_offer(body, author):
    offer = expect(200, "commerce/offers", body, author)[1]
    if any(p["kind"] == "course" for p in body["parts"]):
        configure_purchase(offer["id"], body["amount"], author)
    return offer

def configure_purchase(offer, amount, author):
    fixture = json.loads((Path(__file__).parents[1] / "tools/scenarios/purchase-terms.json").read_text())
    fixture["terms"].update(baseAmount=amount, materialsAmount=amount)
    expect(200, f"commerce/offers/{offer}/purchase-terms", fixture, author)

def accepted_purchase(order, buyer):
    rows = expect(200, "commerce/orders?plans=3", session=buyer)[1]
    row = next(row for row in rows if row["id"] == order)
    if any(part["kind"] == "club" for part in row["parts"]):
        from club_terms_fixture import show, agreement
        return {"clubAgreement":agreement(show(buyer,order=order))}
    quote = row.get("purchaseQuote")
    return {"purchaseAcceptance": quote["token"]} if quote else {}

def cookie(headers):
    jar = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        jar.load(value)
    assert jar and all(value["httponly"] for value in jar.values())
    return "; ".join(f"{key}={value.value}" for key, value in jar.items())

def support_message(address, subject):
    mailbox = status["mailboxUrl"] + "/api/v1/"
    with urlopen(mailbox + "messages", timeout=3) as response:
        messages = json.load(response)["messages"]
    matching = [
        m for m in messages if m["Subject"] == subject
        and [p["Address"] for p in m["To"]] == [address]
    ]
    assert len(matching) == 1
    with urlopen(mailbox + "message/" + matching[0]["ID"], timeout=3) as response:
        return json.load(response)["Text"]


def account(email=None):
    email = email or f"reader-{uuid4().hex}@example.test"
    expect(200, "auth/request-code", {"email": email})
    mailbox = status["mailboxUrl"] + "/api/v1/"
    for _ in range(50):
        with urlopen(mailbox + "messages", timeout=3) as response:
            messages = json.load(response)["messages"]
        message = next((m for m in messages if any(p["Address"] == email for p in m["To"])), None)
        if message:
            with urlopen(mailbox + "message/" + message["ID"], timeout=3) as response:
                code = re.search(r"\b\d{6}\b", json.load(response)["Text"]).group()
            return email, cookie(expect(200, "auth/sign-in", {"email": email, "code": code})[0])
        time.sleep(.1)
    raise AssertionError("Local OTP missing")

def sql(statement, **variables):
    args = [item for key, value in variables.items() for item in ("-v", f"{key}={value}")]
    return output("docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", *args, data=statement)
