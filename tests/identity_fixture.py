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

from cabinet_fixture import account, api, bot, cookie, db, expect, output, revision, sql, status, web
assert status["telegramMode"] == "controlled"
user = 1000000000 + secrets.randbelow(800000000)
other = user + 1
updates = count(secrets.randbits(42))
prefix = "auth/telegram/"

def begin(purpose, session=None, email=None, agent=None):
    _, result = expect(200, prefix + "begin", {"purpose":purpose, **({"email": email} if email else {})}, session, agent)
    assert result.pop("confirmationCode") == result["attemptId"][:8]
    url = urlparse(result.pop("botUrl"))
    assert url.hostname == "telegram.invalid"
    return result, parse_qs(url.query)["start"][0]

def update(sender, text, callback=False, update_id=None, delivery="delivered", *,
           client="dist/apps/telegram/controlled.js", date=None, notice=False, name={}):
    person = {"id": sender, "is_bot": False, **name}
    chat = {"type": "private", "id": sender}
    event = {"callback_query": {"id": "synthetic", "from": person, "message": {"chat": chat}, "data": text}} if callback else {
        "message": {"chat": chat, "from": person, "text": text}}
    event["update_id"] = next(updates) if update_id is None else update_id
    if notice and date is None:
        date = int(time.time())
    if date is not None:
        event["message"]["date"] = date
    return json.loads(output("docker","exec","-i",bot,"node",client,delivery,*(["notice"] if notice else []),data=json.dumps(event)))

def start(sender, token):
    return update(sender, "/start " + token)

def decide(sender, attempt, choice="approve", update_id=None):
    return update(sender, choice + ":" + attempt["attemptId"], True, update_id)
