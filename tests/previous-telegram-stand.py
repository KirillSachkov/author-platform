"""Exercise the previous controlled bot against the current installation."""
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from identity_fixture import account, begin, bot, cookie, decide, expect, output, prefix, revision, start, update, user

previous = Path(".ci/previous-bot")
previous_revision = output("git", "-C", str(previous), "rev-parse", "HEAD")
directory = "/app/previous-" + uuid4().hex
output("docker", "cp", str(previous / "dist"), bot + ":" + directory)
client = directory + "/apps/telegram/controlled.js"

email, session = account()
for purpose in ("link", "login"):
    attempt, token = begin(purpose, session=session) if purpose == "link" else begin(purpose, email=email)
    assert update(user, "/start " + token, client=client)["kind"] == "prompt"
    assert update(user, "approve:" + attempt["attemptId"], True, client=client)["kind"] == "message"
    headers, _ = expect(200, prefix + "complete", attempt, session if purpose == "link" else None)
    if purpose == "login":
        assert expect(200, "account", session=cookie(headers))[1]["email"] == email

_, change = expect(200, "account/contact/begin", {"kind": "email", "current": "telegram",
                                                   "email": "new-" + email}, session)
token = parse_qs(urlparse(change["botUrl"]).query)["start"][0]
reply = update(user, "/start " + token, client=client)
assert reply["kind"] == "message" and "обновляется" in reply["text"]
assert expect(409, "account/contact/current", {"id": change["id"]}, session)[1]["error"] == "pending"
prompt = start(user, token)
assert prompt["purpose"] == "change-current"
decide(user, prompt)
expect(200, "account/contact/current", {"id": change["id"]}, session)
expect(200, "account/contact/cancel", {"id": change["id"]}, session)
print(json.dumps({"revision": revision, "previousBot": previous_revision, "link": 200, "login": 200,
                  "changeOnPrevious": "upgrade_message", "sameLinkOnNewBot": "approved", "provider": "controlled"}))
