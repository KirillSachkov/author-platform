"""Exercise owner controls on a disposable stand and check both sides of cleanup."""
from datetime import datetime, timezone
from urllib.parse import urlencode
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
from library_rehearsal import check_library, record_library

course_labels = ("Курс по прежним условиям · Покупка", "Курс по прежним условиям · Ручная выдача")

helpers = runpy.run_path(str(Path(__file__).with_name("feature-checks-stand.py")))
parser = argparse.ArgumentParser()
parser.add_argument("--video-dir", type=Path)
parser.add_argument("--migration-only", action="store_true")
parser.add_argument("--cutover", default=datetime.now(timezone.utc).date().isoformat())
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
    code, _, page = owner_request(control + "/start/" + key, "POST", urlencode({"cutover": args.cutover}) if key.startswith("migration") else None)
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
    delegated(token, "start", 400, situation=key, cutover="2024-02-30")
    delegated(token, "start", 400, situation="visit", cutover=args.cutover)
    delegated(token, "start", 400, situation="invalid")
    assert delegated(token, "current")["run"] is None
    def begin(_):
        return delegated(token, "start", situation=key, cutover=args.cutover)
    with ThreadPoolExecutor(2) as pool:
        first, second = pool.map(begin, range(2))
    run = first["run"]
    assert run == second["run"] and run["phase"] == "active"
    assert run["situation"] == key and run["cutover"] == args.cutover
    delegated(token, "start", 409, situation="author")
    delegated(token, "start", 409, situation=key, cutover="2020-01-02" if args.cutover=="2020-01-01" else "2020-01-01")
    delegated(token, "finish", 404, id=str(uuid4()))
    state = delegated(token, "current")
    assert state["run"] == run and state["revision"] == status["revision"]
    return token, run["id"], urlsplit(first["entry"])

def verify_delegation(key, token, run_id, link, cookie, agent_link, proof):
    assert link.netloc == agent_link.netloc and run_id in owner_request(control)[2].decode()
    agent_cookie = enter(agent_link)
    assert request(agent_link.netloc, agent_link.path)[0] == 403
    old_path = "/materials/morning-light"
    assert request(link.netloc, old_path, agent_cookie)[1]["location"] == request(link.netloc, old_path, cookie)[1]["location"]
    if key == "migration-lifetime":
        assert delegated(token, "report", id=run_id) == json.loads(owner_request(control + "/report")[2])
    if key == "migration":
        check_library(lambda path: request(link.netloc, path, agent_cookie), proof["library"], proof["cohort"]["phase"] == "active")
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
    for action in ("resume", "finish", "report"):
        delegated(token, action, 401, id=run_id)
    delegated(token, "start", 401, situation=key, cutover=args.cutover)
    delegated(token, "current", 401)
    assert delegated(replacement, "current")["run"]["id"] == run_id
    return replacement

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

def restart_migration_child(run_id):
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
if (matches.length !== 1) throw Error("Expected one isolated migration process");
process.kill(Number(matches[0]), "SIGTERM");
"""
    subprocess.run(["docker", "exec", project+"-api-1", "node", "-e", script, str(run_id)], check=True)

def record_terms(link, cookie, key, phase, library):
    from playwright.sync_api import sync_playwright
    directory = args.video_dir.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    base = f"http://{link.netloc}"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        context = browser.new_context(viewport={"width": 980, "height": 800}, record_video_dir=directory)
        try:
            context.add_cookies([{"name": name, "value": morsel.value, "url": base}
                                 for name, morsel in SimpleCookie(cookie).items()])
            page = context.new_page()
            page.goto(base + "/materials/morning-light")
            page.get_by_text("Утренний свет", exact=True).first.wait_for()
            if key == "migration":
                record_library(page, base, library, directory, phase == "active")
            page.goto(base + "/account")
            terms = page.get_by_text("Условия переноса", exact=True)
            terms.scroll_into_view_if_needed()
            page.get_by_text("Группа по прежним условиям", exact=True).first.wait_for()
            if phase == "lifetime":
                for label in course_labels:
                    page.get_by_text(label, exact=True).wait_for()
            if phase != "scheduled":
                page.get_by_text("Закрытый канал", exact=True).first.wait_for()
            page.screenshot(path=directory / (key + ".png"))
            if phase == "lifetime":
                context.add_cookies([{"name": name, "value": morsel.value, "url": origin}
                                     for name, morsel in SimpleCookie(owner).items()])
                page.goto(origin + control)
                final = page.locator("section").filter(has_text="На сверку по итогам проверки")
                second = page.locator("section").filter(has_text="На момент второй партии")
                for section in (final, second):
                    section.get_by_text("renewal:overlap").wait_for()
                    section.get_by_text("prepayment:prepaid").wait_for()
                second.get_by_text("prepayment:overlap").wait_for()
                assert "prepayment:overlap" not in final.inner_text()
                page.screenshot(path=directory / "migration-review.png", full_page=True)
            video = page.video
        finally:
            context.close()
            browser.close()
        Path(video.path()).rename(directory / (key + ".webm"))

if not args.existing_owner:
    helpers["set_author"](status, "grant", email)
try:
    if args.migration_only:
        for key in ("migration-lifetime", "migration", "migration-boundary"):
            token = None
            if not args.existing_owner and key != "migration-boundary":
                token, delegated_id, agent_link = delegated_start(key)
            link = start(key)
            cookie = enter(link)
            try:
                run_id = UUID(link.hostname.split(".")[0][4:])
                code, headers, _ = request(link.netloc, "/materials/morning-light", cookie)
                assert code == 302 and re.fullmatch(r"/lessons/[0-9a-f-]{36}", headers["location"])
                code, _, page = request(link.netloc, headers["location"], cookie)
                assert code == 200 and "Утренний свет" in page.decode()
                assert "Дневник.txt" in page.decode() and "Рассвет.webm" in page.decode()
                assert request(link.netloc, "/materials/unknown", cookie)[0] == 404
                proof = json.loads(subprocess.check_output([
                    "docker", "exec", project+"-api-1", "node", "-e",
                    "console.log(JSON.stringify(require(process.argv[1]).proof))",
                    "/var/lib/scenarios/"+str(run_id)+"/fixture.json",
                ]))
                if token:
                    token = verify_delegation(key, token, delegated_id, link, cookie, agent_link, proof)
                if key == "migration-lifetime":
                    lifetime = proof["cohort"]
                    code, _, report = owner_request(control + "/report")
                    assert code == 200 and json.loads(report)["revision"] == status["revision"]
                    assert json.loads(report)["cohort"]["phase"] == lifetime["phase"]
                    if datetime.fromisoformat(lifetime["cutover"].replace("Z","+00:00")) <= datetime.now(timezone.utc):
                        assert lifetime["phase"] == "lifetime" and lifetime["lifetimeCount"] == 2
                        assert lifetime["unchangedBilling"] and lifetime["progressRetained"]
                        assert json.loads(report)["cohort"]["existingMembershipHeld"] is True
                        assert len(lifetime["members"]) == 4
                        cohort = json.loads(report)["cohort"]
                        pending = ["account:unmatched", "renewal:overlap", "participant:ended", "prepayment:prepaid"]
                        assert cohort["review"] == lifetime["review"] == pending
                        assert cohort["second"]["review"] == lifetime["second"]["review"] == [
                            "account:unmatched", "renewal:overlap", "prepayment:overlap", "participant:ended", "prepayment:prepaid"
                        ]
                        review_page = owner_request(control)[2].decode()
                        final, second = review_page.split("<h2>На момент второй партии</h2>")
                        assert "<h2>На сверку по итогам проверки</h2>" in final
                        for section in (final, second):
                            assert "Обнаружено платное продление (renewal:overlap)" in section
                            assert "Не подтверждена разовая предоплата (prepayment:prepaid)" in section
                        assert "Не подтверждена разовая предоплата (prepayment:overlap)" in second
                        assert "prepayment:overlap" not in final
                        account_page = request(link.netloc, "/account", cookie)[2].decode()
                        assert "Клуб · Бессрочный доступ" in account_page
                        for label in course_labels:
                            assert account_page.count(label) == 1, label
                        assert request(link.netloc, "/materials/morning-light?from=mail", cookie)[0] == 302
                        assert request(link.netloc, "/materials/morning-light")[0] == 403
                    else:
                        assert lifetime["phase"] == "scheduled"
                if key == "migration-boundary" and proof["cohort"]["phase"] == "active":
                    restart_migration_child(run_id)
                    deadline = time.monotonic() + 10
                    while request(link.netloc, "/account", cookie)[0] != 410:
                        assert time.monotonic() < deadline, "Supervisor did not observe the stopped child"
                        time.sleep(0.1)
                    resumed = start(key)
                    assert resumed.netloc == link.netloc
                    cookie = enter(resumed)
                    code, _, groups = request(link.netloc, "/api/v1/community/club", cookie)
                    assert code == 200 and [g["state"] for g in json.loads(groups)["rows"]] == ["member"]
                    proof["cohort"]["resumedLifetimeGroup"] = True
                phase = proof["cohort"]["phase"]
                if key == "migration":
                    library = proof["library"]
                    check_library(lambda path: request(link.netloc, path, cookie), library, phase == "active")
                if args.video_dir:
                    record_terms(link, cookie, key, phase, proof["library"])
                assert proof["revision"] == status["revision"] and proof["replay"]["unchanged"] == 3
            finally:
                finish(link, cookie, token)
        proof["library"] = {
            **library,
            "browser": library.get("browser", "Не запускался"),
            "external": "Не проверялось",
            "owner": "Личная приёмка ожидается",
        }
        assert proof["cohort"]["cutover"] == args.cutover + "T00:00:00.000Z"
        if proof["cohort"]["phase"] == "active":
            assert proof["cohort"]["expired"]["lifetimeGroupRejoined"]
        print(json.dumps({**proof, "delegatedParity":not args.existing_owner, "lifetime":lifetime, "oldLink":302, "unknownLink":404, "isolatedDatabaseRemoved":True}))
        raise SystemExit(0)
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
    # The profiles are off inside a run, so no page offers them.
    for path in ("/","/account","/author/settings"):
        code, _, body = request(first.netloc,path,session)
        assert code == 200 and b"author/profiles" not in body, (path, code)
    assert request(first.netloc,"/author/profiles",session)[0] == 404
    assert b'href="/author/profiles"' in owner_request("/author/settings")[2]
    assert owner_request("/author/profiles")[0] == 200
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
            library=json.loads(request(link.netloc,"/api/v1/courses/library",cookie)[2])
            assert library["courses"][0]["continueRoute"]
        if role == "telegram":
            invitation = request(link.netloc, "/__scenario/message", cookie)[2].decode()
            reply = re.search(r"<p>Входящее сообщение: /start</p><p>([^<]+)</p>", invitation)
            assert reply and "Войти через Telegram" in reply[1] and "номер запроса" in reply[1] and "Пробный урок" not in reply[1]
            assert invitation.count('href="/account">Открыть платформу</a>') == 1
            assert sql("SELECT count(*) FROM funnels.contact", database) == "0"
            assert sql("""SELECT objects->>'kind' FROM activity.event
                WHERE kind='delivery.delivered' AND objects->>'entryUpdate'='1'""", database) == "service"
        finish(link,cookie)
    assert material(owner_host,owner,"read",materialId=outside["id"])["draft"]["title"]=="Контрольный черновик"
    print(json.dumps({"revision":status["revision"], "situations":4,"duplicateStart":True,"interruptedCreation":True,
        "interruptedCleanup":True,"ownerSessionPreserved":True,"outsideDraftPreserved":True,"cleanRestart":True,
        "staleLinksRevoked":True,"removedRunDatabaseAndFiles":True}))
finally:
    if not args.existing_owner:
        helpers["set_author"](status, "revoke", email)
