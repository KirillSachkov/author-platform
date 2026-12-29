"""Exercise owner controls on a disposable stand and check both sides of cleanup."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path
import argparse
import hashlib
import secrets
import json
import re
import runpy
import subprocess
import time
from urllib.parse import urlsplit
from uuid import UUID, uuid4

helpers = runpy.run_path(str(Path(__file__).with_name("feature-checks-stand.py")))
parser = argparse.ArgumentParser()
parser.add_argument("--light", action="store_true")
parser.add_argument("--existing-owner", help="Existing synthetic owner on the task's light stand")
args = parser.parse_args()
if args.light:
    status = json.loads(subprocess.check_output(["./stand","status","--light"]))
    assert status["owned"] and status["health"] == "ready" and status["mailMode"] == "local"
    assert status["revision"] == subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
else:
    status = helpers["prepare_stand"]()
if args.existing_owner:
    assert args.light and args.existing_owner.endswith("@example.test")
assert status["telegramMode"] == "controlled"
origin = status["url"]
port = urlsplit(origin).port
assert urlsplit(origin).hostname == "127.0.0.1"
control = "/author/verification/runs"
project = status["project"]
email = args.existing_owner or f"owner-{uuid4().hex}@example.test"
owner = helpers["sign_in"](status, email)

def request(host, path, cookie="", method="GET", data=None, token=None):
    client = HTTPConnection("127.0.0.1", port, timeout=100)
    headers = {"Host": host, "Origin": "http://" + host, "Cookie": cookie}
    if token:
        headers = {"Host": host, "Authorization": "Bearer " + token}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if isinstance(data, str) else "application/json"
    client.request(method, path, data if isinstance(data,str) else json.dumps(data) if data is not None else None, headers)
    try:
        reply = client.getresponse()
        body = reply.read()
        return reply.status, reply.headers, body
    finally:
        client.close()

owner_host = urlsplit(origin).netloc
def owner_request(path, method="GET", data=None):
    return request(owner_host, path, owner, method, data)

def start(key):
    code, _, page = owner_request(control + "/start/" + key, "POST")
    assert code == 200, (key, code)
    return urlsplit(re.search(rb'href="(http://[^"]+)"', page)[1].decode())

def enter(link):
    code, headers, body = request(link.netloc, link.path)
    assert code == 200 and b"refresh" in body, (link.hostname, code)
    jar = SimpleCookie()
    for value in headers.get_all("Set-Cookie"):
        jar.load(value)
    return "; ".join(k + "=" + v.value for k, v in jar.items())

scenario_api = "/api/v1/author/scenarios"

def connect(token=None):
    token = token or secrets.token_urlsafe(32)
    fingerprint = hashlib.sha256(token.encode()).hexdigest()
    assert owner_request("/api/v1/delegation/connect", "POST", {"fingerprint": fingerprint})[0] == 200
    return token

def delegated(token, action, expected=200, **fields):
    code, headers, body = request(owner_host, scenario_api, method="POST",
                                  data=dict(action=action, **fields), token=token)
    assert code == expected, (action, code)
    assert "no-store" in headers["Cache-Control"]
    assert token.encode() not in body
    if code == 200:
        return json.loads(body)

def delegated_start(key):
    token = connect()
    buyer = helpers["sign_in"](status, f"buyer-{uuid4().hex}@example.test")
    for cookie in ("", buyer, owner):
        assert request(owner_host, scenario_api, cookie, "POST", {"action":"current"})[0] == 401
    assert request("example.test", scenario_api, method="POST", data={"action":"current"}, token=token)[0] == 403
    for host in ("localhost:0", "localhost:65536"):
        result = request(host, scenario_api, method="POST", data={"action":"start","situation":"visit"}, token=token)
        assert delegated(token, "current")["run"] is None
        assert result[0] == 403
    delegated(token, "start", 400, situation=key, unknown="value")
    delegated(token, "start", 400, situation="invalid")
    assert delegated(token, "current")["run"] is None
    def begin(_):
        return delegated(token, "start", situation=key)
    with ThreadPoolExecutor(2) as pool:
        first, second = pool.map(begin, range(2))
    run = first["run"]
    assert run == second["run"] and run["phase"] == "active"
    assert run["situation"] == key
    delegated(token, "start", 409, situation="author")
    delegated(token, "finish", 404, id=str(uuid4()))
    state = delegated(token, "current")
    assert state["run"] == run and state["revision"] == status["revision"]
    return token, run["id"], urlsplit(first["entry"])

def verify_delegation(key, token, run_id, link, cookie, agent_link):
    assert link.netloc == agent_link.netloc and run_id in owner_request(control)[2].decode()
    agent_cookie = enter(agent_link)
    assert request(agent_link.netloc, agent_link.path)[0] == 403
    assert library(link, agent_cookie) == library(link, cookie)
    repeated = urlsplit(delegated(token, "resume", id=run_id)["entry"])
    immediate = urlsplit(delegated(token, "resume", id=run_id)["entry"])
    unused = urlsplit(delegated(token, "resume", id=run_id)["entry"])
    assert owner_request("/api/v1/delegation/revoke", "POST", {})[0] == 200
    assert request(link.netloc, immediate.path)[0] == 403
    assert request(link.netloc, "/account", agent_cookie)[0] == 403
    assert owner_request(control + "/resume/" + run_id, "POST")[0] == 200
    assert request(link.netloc, "/account", cookie)[0] == 200
    connect(token)
    assert request(link.netloc, "/account", agent_cookie)[0] == 403
    assert request(link.netloc, repeated.path)[0] == 403
    renewed = urlsplit(delegated(token, "resume", id=run_id)["entry"])
    assert request(link.netloc, "/account", enter(renewed))[0] == 200
    assert request(link.netloc, "/account", agent_cookie)[0] == 403
    assert owner_request("/api/v1/delegation/revoke", "POST", {})[0] == 200
    replacement = connect()
    resumed = urlsplit(delegated(replacement, "resume", id=run_id)["entry"])
    assert request(link.netloc, "/account", enter(resumed))[0] == 200
    assert request(link.netloc, unused.path)[0] == 403
    assert request(link.netloc, "/account", agent_cookie)[0] == 403
    for action in ("resume", "finish"):
        delegated(token, action, 401, id=run_id)
    delegated(token, "start", 401, situation=key)
    delegated(token, "current", 401)
    assert delegated(replacement, "current")["run"]["id"] == run_id
    return replacement

def library(link, cookie):
    code, _, body = request(link.netloc, "/api/v1/courses/library", cookie)
    assert code == 200
    return json.loads(body)

def material(host, cookie, action, **fields):
    code, _, body = request(host, "/api/v1/materials", cookie, "POST", {"action":action, **fields})
    assert code == 200, (action, code)
    return json.loads(body)

def sql(statement, database="platform"):
    return subprocess.check_output(["docker","exec","-i",project+"-postgres-1","psql","-U","platform","-d",database,"-XAtq","-v","ON_ERROR_STOP=1"],input=statement,text=True).strip()

def finish(link, cookie, token=None):
    if token:
        run_id = str(UUID(link.hostname.split(".")[0][4:]))
        assert delegated(token, "finish", id=run_id)["finished"]
        assert delegated(token, "current")["run"] is None
        assert "Активного прогона нет" in owner_request(control)[2].decode()
        assert owner_request("/api/v1/delegation/revoke", "POST", {})[0] == 200
    else:
        code, _, page = request(link.netloc,"/__scenario/finish",cookie,"POST")
        assert code == 200 and (origin + "/author/verification").encode() in page
    assert request(link.netloc, "/account", cookie)[0] == 410
    run = UUID(link.hostname.split(".")[0].removeprefix("run-"))
    assert sql(f"SELECT count(*) FROM pg_database WHERE datname='scenario_{run.hex}'") == "0"
    subprocess.run(["docker","exec",project+"-api-1","test","!","-e","/var/lib/scenarios/"+str(run)],check=True)
    assert owner_request("/api/v1/author")[0] == 200

# Simulate storage failure at the two durable boundaries. Retry through the owner UI.
def fail_transition(event):
    sql(f"""CREATE FUNCTION stand.fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'controlled interruption'; END $$;
    CREATE TRIGGER fixture_failure BEFORE {event} ON stand.scenario_run
    FOR EACH ROW EXECUTE FUNCTION stand.fixture_failure();""")

def permit_transition():
    sql("DROP TRIGGER fixture_failure ON stand.scenario_run; DROP FUNCTION stand.fixture_failure();")

def stop_child(run_id):
    # The supervisor keeps the run and its isolated database. Stop only that run's child.
    script = r"""
const fs = require("node:fs");
const path = "SCENARIO_ROOT=/var/lib/scenarios/" + process.argv[1];
const matches = fs.readdirSync("/proc").filter(pid => {
  if (!/^\d+$/.test(pid)) return false;
  try {
    return fs.readFileSync("/proc/" + pid + "/cmdline","utf8").split("\0").includes("tools/scenarios/runtime.mjs")
      && fs.readFileSync("/proc/" + pid + "/environ","utf8").split("\0").includes(path);
  } catch { return false; }
});
if (matches.length !== 1) throw Error("Expected one isolated process");
process.kill(Number(matches[0]), "SIGTERM");
"""
    subprocess.run(["docker", "exec", project+"-api-1", "node", "-e", script, str(run_id)], check=True)

if not args.existing_owner:
    helpers["set_author"](status, "grant", email)
try:
    # A delegated client starts, resumes and finishes the run that the owner sees.
    if not args.existing_owner:
        token, delegated_id, agent_link = delegated_start("learner")
        link = start("learner")
        cookie = enter(link)
        token = verify_delegation("learner", token, delegated_id, link, cookie, agent_link)
        finish(link, cookie, token)
    outside = material(owner_host,owner,"create",title="Контрольный черновик")
    fail_transition("UPDATE")
    try:
        assert owner_request(control+"/start/author","POST")[0] == 503
        assert "Работа автора" in owner_request(control)[2].decode()
    finally:
        permit_transition()
    with ThreadPoolExecutor(2) as pool:
        first, second = pool.map(start, ["author","author"])
    assert first.netloc == second.netloc
    session = enter(first)
    assert enter(second)
    assert request(first.netloc, first.path)[0] == 403
    assert request(first.netloc,"/api/v1/author",session)[0] == 200
    assert request(first.netloc,"/api/v1/author")[0] == 403
    for path in ("/","/account","/author/settings"):
        assert request(first.netloc,path,session)[0] == 200, path
    code, headers, _ = request(first.netloc,"/login",session)
    assert code == 303 and headers["location"] == "/account"
    assert material(first.netloc,session,"search",query="Контрольный черновик")["matches"] == []
    local = material(first.netloc,session,"create",title="Черновик этого прогона")
    asset = material(first.netloc,session,"upload",materialId=local["id"],mime="application/octet-stream",data="Y29udHJvbA==")
    assert asset["assetId"]
    fail_transition("DELETE")
    try:
        assert request(first.netloc,"/__scenario/finish",session,"POST")[0] == 503
    finally:
        permit_transition()
    old_id = str(UUID(first.hostname.split(".")[0][4:]))
    assert owner_request(control+"/finish/"+old_id,"POST")[0] == 303
    assert request(first.netloc,"/account",session)[0] == 410
    again = start("author")
    cookie = enter(again)
    assert again.netloc != first.netloc
    assert material(again.netloc,cookie,"search",query="Черновик этого прогона")["matches"] == []
    finish(again,cookie)
    for role in ("visit","learner","telegram"):
        link = start(role)
        cookie = enter(link)
        code, _, body = request(link.netloc,"/api/v1/account",cookie)
        assert code == (200 if role == "learner" else 401)
        database = "scenario_" + UUID(link.hostname.split(".")[0][4:]).hex
        assert sql("SELECT count(*) FROM identity.author", database) == "0", "Product fixtures must release their preparation role"
        assert sql(f"SELECT has_table_privilege('{database}', 'identity.session', 'SELECT')") == "f"
        if role == "learner":
            orders=json.loads(request(link.netloc,"/api/v1/commerce/orders",cookie)[2])
            assert len(orders)==1 and orders[0]["paid"] and orders[0]["issued"]
            courses = library(link, cookie)
            assert courses["courses"][0]["continueRoute"]
            # The process stops, the run and its data stay.
            stop_child(UUID(link.hostname.split(".")[0][4:]))
            deadline = time.monotonic() + 10
            while request(link.netloc, "/account", cookie)[0] != 410:
                assert time.monotonic() < deadline, "Supervisor did not observe the stopped child"
                time.sleep(0.1)
            resumed = start(role)
            assert resumed.netloc == link.netloc
            cookie = enter(resumed)
            assert library(link, cookie) == courses
        if role == "telegram":
            invitation = request(link.netloc, "/__scenario/message", cookie)[2].decode()
            reply = re.search(r"<p>Входящее сообщение: /start</p><p>([^<]+)</p>", invitation)
            assert reply and "Войти через Telegram" in reply[1] and "подтверди вход здесь" in reply[1] and "Пробный урок" not in reply[1]
            assert invitation.count('href="/account">Открыть платформу</a>') == 1
            assert sql("SELECT count(*) FROM funnels.contact", database) == "0"
            assert sql("""SELECT objects->>'kind' FROM activity.event
                WHERE kind='delivery.delivered' AND objects->>'entryUpdate'='1'""", database) == "service"
        finish(link,cookie)
    assert material(owner_host,owner,"read",materialId=outside["id"])["draft"]["title"]=="Контрольный черновик"
    print(json.dumps({"revision":status["revision"], "situations":4,"duplicateStart":True,"interruptedCreation":True,
        "interruptedCleanup":True,"ownerSessionPreserved":True,"outsideDraftPreserved":True,"cleanRestart":True,"stoppedChildResumed":True,"delegatedParity":not args.existing_owner,
        "staleLinksRevoked":True,"removedRunDatabaseAndFiles":True}))
finally:
    if not args.existing_owner:
        helpers["set_author"](status, "revoke", email)
