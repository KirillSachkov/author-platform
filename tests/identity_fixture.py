"""Public cabinet operations and controlled private-chat updates on an owned build."""
from http.cookies import SimpleCookie
from itertools import count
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

status = json.loads(output("./stand", "status"))
revision = output("git", "rev-parse", "HEAD")
assert status["owned"] and status["revision"] == revision and status["health"] == "ready"
assert status["telegramMode"] == "controlled" and status["mailMode"] == "local"
web = status["url"]
bot = status["project"] + "-telegram-1"
db = status["project"] + "-postgres-1"
user = 1000000000 + secrets.randbelow(800000000)
other = user + 1
updates = count(secrets.randbits(42))
prefix = "auth/telegram/"

def api(path, body=None, session=None):
    headers = {"Content-Type": "application/json", "Origin": web}
    if session:
        headers["Cookie"] = session
    req = Request(web + "/api/v1/" + path, headers=headers,
                  data=json.dumps(body).encode() if body is not None else None)
    try:
        response = urlopen(req, timeout=15)
    except HTTPError as err:
        response = err
    with response:
        return response.status, response.headers, json.load(response)

def expect(code, path, body=None, session=None):
    actual, headers, result = api(path, body, session)
    assert actual == code, (path, actual, code, result.get("error"))
    return headers, result

def cookie(headers):
    jar = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        jar.load(value)
    assert jar and all(value["httponly"] for value in jar.values())
    return "; ".join(f"{key}={value.value}" for key, value in jar.items())

def account():
    email = f"reader-{uuid4().hex}@example.test"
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

def begin(purpose, session=None, email=None):
    _, result = expect(200, prefix + "begin", {"purpose":purpose, **({"email": email} if email else {})}, session)
    assert result.pop("confirmationCode") == result["attemptId"][:8]
    url = urlparse(result.pop("botUrl"))
    assert url.hostname == "telegram.invalid"
    return result, parse_qs(url.query)["start"][0]

def update(sender, text, callback=False, update_id=None, delivery="delivered", *,
           client="dist/apps/telegram/controlled.js"):
    person = {"id": sender, "is_bot": False}
    chat = {"type": "private", "id": sender}
    event = {"callback_query": {"id": "synthetic", "from": person, "message": {"chat": chat}, "data": text}} if callback else {
        "message": {"chat": chat, "from": person, "text": text}}
    event["update_id"] = next(updates) if update_id is None else update_id
    return json.loads(output("docker","exec","-i",bot,"node",client,delivery,data=json.dumps(event)))

def start(sender, token):
    return update(sender, "/start " + token)

def decide(sender, attempt, choice="approve", update_id=None):
    return update(sender, choice + ":" + attempt["attemptId"], True, update_id)

def sql(statement, **variables):
    args = [item for key, value in variables.items() for item in ("-v", f"{key}={value}")]
    return output("docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", *args, data=statement)
