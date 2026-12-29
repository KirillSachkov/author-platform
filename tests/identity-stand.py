"""Exercise sign-in on a disposable, owned stand, including an API restart."""
from concurrent.futures import ThreadPoolExecutor
from email.message import Message
from http.cookies import SimpleCookie
import hashlib
import json
import re
import subprocess
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4


def output(*args, **opts):
    return subprocess.check_output(args, text=True, **opts).strip()


status = json.loads(output("./stand", "status"))
revision = output("git", "rev-parse", "HEAD")
assert status["health"] == "ready" and status["owned"] and revision == status["revision"]
assert status["mailMode"] == "local", "Для синтетических отправок нужен Mailpit"
url = status["url"]
mail = status["mailboxUrl"]
api = status["project"] + "-api-1"
db = status["project"] + "-postgres-1"
email = f"reader-{uuid4().hex}@example.test"


def sql(statement):
    # Only fixed queries and this run's generated synthetic address enter psql.
    return output("docker", "exec", "-i", db, "psql", "-XAt", "-v", "ON_ERROR_STOP=1",
                  "-v", f"email={email}", "-U", "platform", input=statement)


def call(path, data=None, cookie=None):
    headers = {"Origin": url, "Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    req = Request(url + "/api/v1/" + path, headers=headers,
                  data=None if data is None else json.dumps(data).encode())
    try:
        response = urlopen(req, timeout=12)
    except HTTPError as e:
        response = e
    with response:
        return response.status, response.headers, json.load(response)


def expect(status_code, path, data=None, cookie=None):
    result, headers, body = call(path, data, cookie)
    assert result == status_code, (path, result, status_code, body.get("error"))
    return headers, body


def inbox(path):
    with urlopen(mail + "/api/v1/" + path, timeout=5) as response:
        return json.load(response)


def code_for(address, previous=None):
    expect(200, "auth/request-code", {"email": " " + address.upper() + " "})
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        for message in inbox("messages")["messages"]:
            if message["ID"] != previous and any(person["Address"] == address for person in message["To"]):
                letter = inbox("message/" + message["ID"])
                code = re.search(r"\b(\d{6})\b", letter["Text"]).group(1)
                assert re.search(r"<strong[^>]*>" + code + "</strong>", letter["HTML"])
                return code, message["ID"]
        time.sleep(0.1)
    raise AssertionError("Письмо не появилось в локальном ящике")


def session_cookie(headers: Message):
    cookies = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        cookies.load(value)
    assert cookies and all(morsel["httponly"] for morsel in cookies.values())
    return "; ".join(f"{key}={m.value}" for key, m in cookies.items())


def author(action, address=email):
    return output("docker", "exec", "-i", api, "node", "dist/apps/server/author.js", action,
                  input=address + "\n")


def configure_mail(config):
    req = Request(mail + "/api/v1/chaos", method="PUT", data=json.dumps(config).encode(),
                  headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=5) as reply:
        assert reply.status == 200


def verify_inflight_delivery():
    address = f"boundary-{uuid4().hex}@example.test"
    key = hashlib.sha256(address.encode()).hexdigest()
    # Hold the verification write in PostgreSQL, which leaves an actual API
    # request in flight without depending on SMTP latency or wall time.
    command = ["docker", "exec", "-i", db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform"]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as gate:
        gate.stdin.write("BEGIN; LOCK TABLE identity.verification IN ACCESS EXCLUSIVE MODE;\n\\echo holding\n")
        gate.stdin.flush()
        assert gate.stdout.readline().strip() == "holding"
        with ThreadPoolExecutor(max_workers=1) as executor:
            first = executor.submit(call, "auth/request-code", {"email": address})
            try:
                end = time.monotonic() + 5
                while time.monotonic() < end:
                    if sql(f"SELECT count(*) FROM identity.mail_window WHERE address_key = '{key}';") == "1":
                        break
                    time.sleep(0.05)
                else:
                    raise AssertionError("Отправка не началась")
                assert sql(f"UPDATE identity.mail_window SET started_at = now() - interval '61 seconds' WHERE address_key = '{key}';") == "UPDATE 1"
                expect(429, "auth/request-code", {"email": address})
            finally:
                gate.stdin.write("ROLLBACK;\n\\q\n")
                gate.stdin.flush()
                gate.wait(timeout=5)
            assert first.result()[0] == 200
    expect(200, "auth/request-code", {"email": address})


verify_inflight_delivery()
expect(401, "author")
expect(401, "account")
expect(400, "auth/request-code", {"email": "ошибка"})
assert sql("SELECT count(*) FROM identity.author;") == "0", "Нужен отдельный стенд без назначенного автора"
second = f"second-{uuid4().hex}@example.test"
second_code, prior_message = code_for(second)
prior_mail_config = inbox("chaos")
try:
    configure_mail({"Recipient": {"ErrorCode": 451, "Probability": 100}})
    _, failure = expect(503, "auth/request-code", {"email": second})
    assert failure == {"error": "mail_unavailable"}
    failing_email = f"failure-{uuid4().hex}@example.test"
    for _ in range(6):
        expect(503, "auth/request-code", {"email": failing_email})
    expect(429, "auth/request-code", {"email": failing_email})
    log = subprocess.run(["docker", "logs", "--since", "2m", api], text=True, stderr=subprocess.STDOUT, stdout=subprocess.PIPE, check=True).stdout
    # The mail server repeats the address in its answer, the log must not.
    assert re.search(r"Code not delivered \(sign-in\): Error code=EENVELOPE responseCode=451 command=RCPT TO", log)
    assert second not in log and failing_email not in log and second_code not in log
finally:
    configure_mail(prior_mail_config)
headers, _ = expect(200, "auth/sign-in", {"email": second, "code": second_code})
second_cookie = session_cookie(headers)
old_code, prior_message = code_for(second, prior_message)
new_code, _ = code_for(second, prior_message)
expect(400, "auth/sign-in", {"email": second, "code": old_code})
wrong_code = str((int(new_code) + 1) % 1000000).zfill(6)
for _ in range(2):
    expect(400, "auth/sign-in", {"email": second, "code": wrong_code})
expect(400, "auth/sign-in", {"email": second, "code": new_code})
code, message = code_for(email)
signin = {"email": email, "code": code}
wrong = str((int(code) + 1) % 1000000).zfill(6)
expect(400, "auth/sign-in", {"email": email, "code": wrong})
with ThreadPoolExecutor(max_workers=2) as executor:
    attempts = list(executor.map(lambda _: call("auth/sign-in", signin), range(2)))
assert sorted(row[0] for row in attempts) == [200, 400]
winner = next(row for row in attempts if row[0] == 200)
assert winner[2] == {"ok": True}
cookie = session_cookie(winner[1])
expect(400, "auth/sign-in", signin)
_, account = expect(200, "account", cookie=cookie)
assert account["role"] == "buyer" and account["email"] == email
assert sql('SELECT id FROM identity."user" WHERE email = :\'email\' AND "emailVerified";') == account["accountId"]
expect(403, "author", cookie=cookie)
# The server and browser both receive the same fixed seven-day term. Move the
# synthetic session past the library's normal refresh threshold, then read it
# through both public routes and verify neither extends the original grant.
assert any("max-age=604800" in header.lower() for header in winner[1].get_all("Set-Cookie"))
session_filter = """WHERE "userId" = (SELECT id FROM identity."user" WHERE email = :'email')"""
assert sql('SELECT round(extract(epoch FROM ("expiresAt" - "createdAt"))) FROM identity.session ' + session_filter + ';') == "604800"
assert sql("""UPDATE identity.session SET "expiresAt" = "expiresAt" - interval '2 days' """ + session_filter + ';') == "UPDATE 1"
expiry_query = 'SELECT "expiresAt" FROM identity.session ' + session_filter + ';'
deadline = sql(expiry_query)
for route, code_expected in [("account", 200), ("author", 403)]:
    headers, _ = expect(code_expected, route, cookie=cookie)
    assert not headers.get_all("Set-Cookie")
    assert sql(expiry_query) == deadline

output("docker", "restart", api)
for attempt in range(60):
    try:
        if expect(200, "account", cookie=cookie)[1] == account:
            break
    except (URLError, ValueError, AssertionError):
        pass
    time.sleep(0.25)
else:
    raise AssertionError("Кабинет не восстановился после перезапуска API")

author("grant")
try:
    author("grant")
    assert expect(200, "author", cookie=cookie)[1]["role"] == "author"
    try:
        author("grant", second)
    except subprocess.CalledProcessError as refusal:
        assert refusal.returncode == 1
    else:
        raise AssertionError("Другой кабинет получил уже назначенную роль")
    expect(403, "author", cookie=second_cookie)
    assert sql("SELECT count(*) FROM identity.author;") == "1"
finally:
    author("revoke")
expect(403, "author", cookie=cookie)

expect(200, "auth/sign-out", {}, cookie)
expect(401, "account", cookie=cookie)
code, message = code_for(email, message)
headers, _ = expect(200, "auth/sign-in", {"email": email, "code": code})
assert expect(200, "account", cookie=session_cookie(headers))[1] == account

code, _ = code_for(email, message)
# Move just this synthetic verification's deadline into the past.
assert sql("""UPDATE identity.verification SET "expiresAt" = now() - interval '1 second'
              WHERE identifier = 'sign-in-otp-' || :'email';""") == "UPDATE 1"
expect(400, "auth/sign-in", {"email": email, "code": code})
limit_email = f"limit-{uuid4().hex}@example.test"
for _ in range(3):
    expect(200, "auth/request-code", {"email": limit_email})
expect(429, "auth/request-code", {"email": limit_email})
# The minute is over, and the hour still counts: ten codes, then a refusal until it passes.
limit_key = hashlib.sha256(limit_email.encode()).hexdigest()
sql(f"DELETE FROM identity.mail_window WHERE address_key = '{limit_key}';")
assert sql(f"SELECT count(*) FROM identity.mail_delivery WHERE address_key = '{limit_key}';") == "3"
sql(f"INSERT INTO identity.mail_delivery(address_key) SELECT '{limit_key}' FROM generate_series(1,7);")
expect(429, "auth/request-code", {"email": limit_email})
sql(f"UPDATE identity.mail_delivery SET delivered_at = now() - interval '61 minutes' WHERE address_key = '{limit_key}';")
expect(200, "auth/request-code", {"email": limit_email})
output("docker", "stop", status["project"] + "-mailpit-1")
try:
    stopped = json.loads(output("./stand", "status"))
    assert stopped["owned"] and stopped["health"] == "unavailable"
    assert stopped["services"]["mailpit"] != "healthy"
finally:
    restored = json.loads(output("./stand", "up"))
assert restored["owned"] and restored["health"] == "ready" and restored["services"]["mailpit"] == "healthy"
assert restored["revision"] == revision and restored["project"] == status["project"]
print(json.dumps({"revision": revision, "provider": "local SMTP (Mailpit)", "database": "PostgreSQL",
                  "fixedSessionDeadline": True, "inFlightAcrossWindow": True, "mailpitRestartedByStand": True, "deliveryFailureAndRecovery": True, "oneTimeSignIn": True, "sameCabinet": True, "restart": True,
                  "expiredCodeRejected": True, "revokedSessionRejected": True,
                  "guest": 401, "buyer": 403, "author": 200, "revokedAuthor": 403}))
