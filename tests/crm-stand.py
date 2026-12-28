"""Follow synthetic people from the bot to the author's reports on an owned controlled stand."""
import json
import re
import secrets
import subprocess
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen
from cabinet_fixture import report
from identity_fixture import account, begin, bot, decide, expect, output, revision, sql, start, status, update, web

email, owner = account()
output("docker", "exec", "-i", status["project"] + "-api-1",
       "node", "dist/apps/server/author.js", "grant", data=email + "\n")
tag = "crm_" + secrets.token_hex(4)
app = f"/{tag}/"
first = 2000000000 + secrets.randbelow(900000000)
plain, reader = first + 1, first + 2

def controlled(*args):
    return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", *args))

def command(action, **fields):
    return expect(200, "funnels", {"action": action, **fields}, owner)[1]

def page(path, code=200, session=owner):
    try:
        reply = urlopen(Request(web + path, headers={"Cookie": session} if session else {}), timeout=15)
    except HTTPError as err:
        reply = err
    with reply:
        assert reply.status == code, (path, reply.status, code)
        return reply.read().decode()

def fact(html, name):
    return re.search(f"<dt>{name}</dt><dd>(.*?)</dd>", html)[1]

def steps(html):
    return [None if n == "–" else int(n) for n in re.findall(r'<li(?: class="cr-none")?><b>(\d+|–)</b><span class="cr-step">', html)]

saved = command("save", slug=tag, expectedRevision=0, draft={
    "title": "Приложение " + tag, "singleMessage": True, "first": "card",
    "material": {"app": {"label": "Открыть", "url": "https://example.test" + app}},
    "steps": [{"id": "card", "text": "Проверочное приложение", "delaySeconds": 0}]})
version = command("publish", slug=tag, expectedRevision=saved["revision"])["versionId"]
command("entry", source=tag, versionId=version)
funnel = "/author/bot/funnels?source=" + tag
assert steps(page(funnel)) == [0, 0, None, 0, 0]

# The name comes with the first update. A later update brings the new one.
named = {"first_name": "Вера", "username": tag + "_old"}
assert update(first, "/start f_" + tag, name=named)["kind"] == "queued"
assert controlled("tick")["chat"] == str(first)
update(first, "/start f_" + tag, name={"first_name": "Вера", "last_name": "Образцова", "username": tag})
assert controlled("tick")["chat"] == str(first)
listed = page(f"/author/bot/people?q=%40{tag}")
assert "Вера Образцова" in listed and "@" + tag in listed and tag + "_old" not in listed

# Someone who came before names were kept is asked about once. A chat Telegram has lost is not asked again.
update(plain, "/start")
update(reader, "/start f_" + tag)
assert controlled("tick")["chat"] == str(reader)
known = lambda person: sql("""SELECT coalesce(first_name,'-') FROM funnels.profile
    WHERE bot='controlled' AND id=:'id'""", id=str(person))
sql("DELETE FROM funnels.profile WHERE bot='controlled' AND id IN (:'a',:'b')", a=str(plain), b=str(reader))
while controlled("names", json.dumps({str(plain): {"type": "private", "first_name": "Глеб"}}))["reviewed"]:
    pass
assert (known(plain), known(reader), known(first)) == ("Глеб", "-", "Вера")
assert "Глеб" in page(f"/author/bot/people?q={plain}")
assert "Без метки" in page(f"/author/bot/people?q={plain}")

# Telegram signs the launch. The stand holds the key of its controlled bot.
def launch(person, age=0, other=None):
    script = """const c=require("node:crypto"),[id,age,other]=JSON.parse(process.argv[1]);
const key=c.createPrivateKey({key:Buffer.from("302e020100300506032b6570042204201300e76b69191f4f10821df3f1daf9ad5738dd0a91a6fb43a0b960eeac188c35","hex"),format:"der",type:"pkcs8"});
const f={auth_date:String(Math.floor(Date.now()/1000)-age),user:JSON.stringify({id,first_name:"Вера",last_name:"Образцова",username:process.argv[2]})};
const text=["controlled:WebAppData",...Object.entries(f).map(([k,v])=>k+"="+v)].join("\\n");
const signature=c.sign(null,Buffer.from(text),key).toString("base64url");
if(other)f.user=f.user.replace(String(id),String(other));
console.log(new URLSearchParams({...f,signature,hash:"0"}).toString())"""
    return subprocess.check_output(["node", "-e", script, json.dumps([person, age, other]), tag], text=True).strip()

def opened(init, path=app, origin=web):
    request = Request(web + "/api/v1/apps/open", headers={"Content-Type": "application/json", "Origin": origin},
                      data=json.dumps({"app": path, "initData": init}).encode())
    try:
        reply = urlopen(request, timeout=15)
    except HTTPError as err:
        reply = err
    with reply:
        return reply.status

visits = lambda: sql("SELECT coalesce(sum(visits),0) FROM funnels.app_open WHERE app=:'app'", app=app)
assert opened(launch(first, other=reader)) == 403
assert opened(launch(first, age=90000)) == 403
assert opened(launch(first), path="/unknown/") == 404
assert opened(launch(first), origin="https://other.example.test") == 403
assert visits() == "0" and steps(page(funnel)) == [2, 2, None, 0, 0]
assert opened(launch(first)) == opened(launch(first)) == 204
assert visits() == "1", "a repeated request within one visit is counted once"
sql("UPDATE funnels.app_open SET last_at=last_at-interval '1 hour' WHERE app=:'app'", app=app)
assert opened(launch(first)) == 204 and visits() == "2"
assert steps(page(funnel)) == [2, 2, 1, 0, 0]

card = page(f"{funnel}&person=tg-{first}")
for text in ("Вера Образцова", f'href="https://t.me/{tag}"', "Открыто приложение", "Материал получен", "Вход в бот"):
    assert text in card, text
assert fact(card, "Аккаунт на сайте") == "Нет"

# The account joins the same row. The former address of the card still leads to it.
buyer_email, buyer = account()
proof, token = begin("link", buyer)
start(first, token)
decide(first, proof)
expect(200, "auth/telegram/complete", proof, buyer)
assert steps(page(funnel)) == [2, 2, 1, 1, 0]
card = page(f"{funnel}&person=tg-{first}")
assert fact(card, "Почта") == buyer_email and "/author/support/students/" in card
found = page("/author/people?q=" + quote(buyer_email))
assert found.count(" data-person ") == 1 and "Вера Образцова" in found

# A place nobody paid for is full access. It is not a member, a gain, a loss or a sale.
before = report(owner, "club")
returned_email, _ = account()
for email_of, revoked in ((buyer_email, "NULL"), (returned_email, "now()")):
    sql(f"""WITH place AS (INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at,revoked_at)
          SELECT gen_random_uuid(),id,'club',gen_random_uuid(),now()+interval '3 days',{revoked}
          FROM identity."user" WHERE email=:'email' RETURNING purchase_id,account_id)
        INSERT INTO access_club_periods(purchase_id,account_id,paid_at,months) SELECT purchase_id,account_id,now(),1 FROM place""",
        email=email_of)
after = report(owner, "club")
assert {k: after[k] - before[k] for k in ("full", "members", "joined", "gone", "ending")} == {
    "full": 1, "members": 0, "joined": 0, "gone": 0, "ending": 1}
assert after["cohorts"] == before["cohorts"]
ending = report(owner, "people", audience="club", filter="ending", query=buyer_email)["rows"]
assert [p["email"] for p in ending] == [buyer_email] and ending[0]["club"]["since"] and not ending[0]["club"]["paid"]
# The person leaves every number of the funnel and its list. The bot still counts them.
html = page(funnel)
assert steps(html) == [1, 1, 0, 0, 0] and "с полным доступом" in html
assert [fact(html, name) for name in ("Впервые в боте", "Можно писать", "Отписались")] == ["1 из 1", "1", "0"]
assert html.count(" data-person ") == 1
growth = report(owner, "source", source=tag)["growth"]["days"]
assert sum(n for d in growth for n in d["sources"].values()) == 1
assert page("/author/members?filter=ending").count(" data-person ") >= 1

# A message Telegram refused leads the author to its person.
update(reader, "/start f_" + tag)
assert controlled("tick", "rejected")["chat"] == str(reader)
failed = [d for d in report(owner, "bot")["undelivered"] if d["person"] and d["person"]["telegram"] == str(reader)]
assert [(d["kind"], d["state"]) for d in failed] == [("material", "rejected")]
assert 'id="undelivered"' in page("/author/bot/mail")

# The numbers of the menu and every page answer for the whole database.
for path in ("/author", "/author/bot", "/author/bot/funnels", "/author/bot/mail", "/author/people",
             "/author/learning", "/author/members", "/author/payments", "/author/settings"):
    html = page(path)
    assert "Не удалось загрузить" not in html, path
    page(path, 403, buyer)
    page(path, 401, None)
overview = page("/author")
people = lambda html, name: re.search(name + r'</span><span class="cr-value">(.*?)<', html)[1]
assert people(overview, "Люди в боте") == people(page("/author/bot"), "Всего людей")

command("stop", versionId=version)
assert "Остановлена" in page(funnel)
output("docker", "exec", "-i", status["project"] + "-api-1",
       "node", "dist/apps/server/author.js", "revoke", data=email + "\n")
page("/author", 403)
print(json.dumps({"revision": revision, "provider": "controlled", "database": "PostgreSQL", "names": True,
    "backfill": True, "signedOpenings": True, "forgedOpeningRefused": True, "visitCountedOnce": True,
    "accountJoined": True, "clubPlaces": True, "undelivered": True, "authorOnly": True}))
