"""Controlled Telegram and Mailpit on a light stand without a competing worker."""
from datetime import datetime, timedelta, timezone
import json
import os
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
from uuid import uuid4
from club_terms_fixture import configure_club
from cabinet_fixture import account, expect, output, revision, sql, status

assert os.getenv("TEST_LIGHT_STAND") == "1"
container = status["project"] + "-api-1"
owner_email, owner = account()
reader_email, reader = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
slug = "day-" + uuid4().hex
chat = str(100000000 + uuid4().int % 10000000)

def drain(outcome="delivered"):
    script = """
// Run in the light stand API container with synthetic providers only.
import assert from "node:assert/strict";
import { dispatchWorkshopNotice } from "./dist/apps/server/modules/funnels/index.js";
assert.ok(!process.env.TELEGRAM_BOT_ID && !process.env.TELEGRAM_CONFIG_FILE);
const messages = [];
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "http://telegram:8081/funnel-delivery");
  messages.push(JSON.parse(options.body).delivery);
  return new Response(JSON.stringify(process.argv[2] ?? "delivered"), {
    headers: { "X-Telegram-Dispatch": "started" },
  });
};
for (let i = 0; i < 30 && (await dispatchWorkshopNotice()); i++)
  assert.ok(i < 29);
console.log(JSON.stringify(messages));
"""
    return json.loads(output("docker","exec","-i",container,"node","--input-type=module","-",outcome,data=script))

def command(action, session=reader, **fields):
    return expect(200, "workshop", dict(action=action, **fields),session)[1]

def times(minutes):
    start=datetime.now(timezone.utc)+timedelta(minutes=minutes)
    return dict(startsAt=start.isoformat(),endsAt=(start+timedelta(hours=1)).isoformat())

def mail_count(email=None):
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as response:
        return sum("Практика" in m["Subject"] and any(p["Address"]==(email or reader_email) for p in m["To"])
                   for m in json.load(response)["messages"])

def bot_request():
    def controlled(*args,body=None):
        return json.loads(output("docker","exec","-i",container,"node","dist/apps/telegram/controlled.js",*args,
                                 data=json.dumps(body) if body else None))
    event={"update_id":int(chat),"message":{"from":{"id":int(chat),"is_bot":False},
           "chat":{"id":int(chat),"type":"private"},"text":"/start workshop"}}
    for _ in range(2):
        assert controlled("delivered",body=event)["kind"]=="queued"
    job=controlled("tick")
    assert job["chat"]==chat and controlled("tick")["kind"]=="idle"
    return parse_qs(urlparse(job["text"].splitlines()[-1]).fragment)["token"][0]

output(*role,"grant",data=owner_email)
try:
    configure_club(owner)
    offer=expect(200,"commerce/offers",dict(title="Клуб",amount=46000,parts=[
        dict(kind="club",id="00000000-0000-4000-8000-000000000040",title="Клуб",days=None,months=6)]),owner)[1]["id"]
    command("wait")
    command("schedule",owner,slug=slug,title="Практика",liveUrl="https://meeting.example.test",offerId=offer,**times(180))
    assert drain()==[] and mail_count()==1
    token=bot_request()
    assert command("list",None,token=token)["identity"]=="telegram"
    command("register",None,slug=slug,choice="live",token=token)
    command("register",slug=slug,choice="replay")
    command("reschedule",owner,slug=slug,version=1,**times(120))
    moved,=drain()
    assert moved["chat"]==chat and "изменилось" in moved["text"] and mail_count()==2
    assert drain()==[]
    command("reschedule",owner,slug=slug,version=2,**times(30))
    assert any("Скоро начало" in m["text"] for m in drain())
    sql("UPDATE funnels.workshop SET starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' WHERE slug=:'s'",s=slug)
    command("register",None,slug=slug,choice="replay",token=token)
    # Whoever cancelled hears nothing more, by the bot or by email.
    gone_email, gone=account()
    command("register",gone,slug=slug,choice="replay")
    command("leave",gone,slug=slug)
    command("record",owner,slug=slug,version=3,replayUrl="https://video.example.test")
    # Everyone registered is told of the offer, but advertising never goes by email.
    texts=sorted(m["text"].split(" · ")[0] for m in drain())
    assert texts==["Запись доступна","Открыто предложение клуба"] and drain()==[]
    assert mail_count()==4 and mail_count(gone_email)==0
    linked_email, linked=account()
    sql("""INSERT INTO identity.telegram_link(account_id,telegram_id,bot)
           SELECT id,:'chat','controlled' FROM identity."user" WHERE email=:'email'""",chat=chat,email=linked_email)
    def registration():
        return next(i for i in command("list",linked)["items"] if i["slug"]==slug)["registration"]
    assert registration() and registration()["choice"]=="replay"
    command("register",linked,slug=slug,choice="replay")
    assert drain()==[]
    sql("UPDATE funnels.workshop_ticket SET expires_at=now() WHERE contact_id=:'id'",id=chat)
    expect(401,"workshop",dict(action="register",slug=slug,choice="replay",token=token))
    print(json.dumps(dict(revision=revision,waitlist=True,telegram=True,backup=True,rescheduled=True,
                          replay=True,offer="bot only",duplicates=0)))
finally:
    output(*role,"revoke",data=owner_email)
