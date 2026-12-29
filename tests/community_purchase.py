"""Issue course and community rights through a synthetic, signed one-time payment."""
from cabinet_fixture import publish_test_offer
from cabinet_fixture import bot, account, expect, output, status, web
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import parse_qs, urlparse
from uuid import uuid4
import json, time

provider_state_file = "/tmp/community-provider.json"

def provider_command(command):
    script="""const response=await fetch('http://127.0.0.1:9867',{method:'POST',body:process.argv[1]});
    if(!response.ok || await response.text()!=='OK') throw Error('fixture control failed');"""
    output("docker","exec",bot,"node","--input-type=module","-e",script,json.dumps(command))

def start_provider_state(state):
    # All mutations, including setup, go through the fixture's single writer.
    probe="fetch('http://127.0.0.1:9867').then(r=>r.text()).then(console.log).catch(()=>console.log('offline'))"
    def ready():
        return output("docker","exec",bot,"node","-e",probe)=="ready"
    if not ready():
        fixture=Path(__file__).with_name("community-provider-fixture.mjs").read_text()
        output("docker","exec","-i",bot,"sh","-c","cat > /tmp/community-provider.mjs",data=fixture)
        output("docker","exec","-d","-w","/app/dist/packages",bot,"sh","-c","node --input-type=module < /tmp/community-provider.mjs")
        wait(ready)
    provider_command({"reset":state})

def patch_provider_state(*, members=None, clear_events=None, **settings):
    provider_command({"settings":settings,"members":members or {},"clearEvents":clear_events})

def wait(check,timeout=35):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        value=check()
        if value:return value
        time.sleep(.25)
    raise AssertionError("Timed out: "+check.__name__)

def marked_offer(author, person, offer, buyer):
    from identity_fixture import update

    source = "video_" + uuid4().hex[:10]
    draft = {"title": "Основы композиции", "material": {"title": "Памятка", "content": "Упражнение для ролика"},
             "first": "offer", "steps": [{"id": "offer", "text": "Продолжи с практикумом",
                                           "delaySeconds": 0, "offerId": offer}]}
    def command(action, **fields):
        return expect(200, "funnels", dict(action=action, **fields), author)[1]
    saved = command("save", slug=source, expectedRevision=0, draft=draft)
    published = command("publish", slug=source, expectedRevision=saved["revision"])
    entry = command("entry", source=source, versionId=published["versionId"])
    assert parse_qs(urlparse(entry["botUrl"]).query)["start"] == ["f_" + source]
    assert update(person, "/start f_" + source)["kind"] == "queued"
    def tick():
        return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "tick"))
    material = tick()
    assert (material["method"], material["chat"], material["document"]) == ("sendDocument", str(person), "Упражнение для ролика")
    update(person,"/subscribe")
    message = tick()
    assert (message["method"], message["chat"]) == ("sendMessage", str(person))
    destination = urlparse(message["offerUrl"])
    assert (destination.path, parse_qs(destination.query)) == ("/offers/" + offer, {"source": [source]})
    path = destination.path + "?" + destination.query
    with urlopen(Request(web + path, headers={"Cookie": buyer})) as response:
        page = response.read().decode()
    assert "Курс и сообщества" in page and "навсегда" in page and "30 дней" in page
    command("stop", versionId=published["versionId"])
    return source


def confirmed_marked_order(author, account_id, source, offer, order):
    cursor = "0"
    facts = []
    while True:
        page = expect(200, "events?after=" + cursor + "&limit=100", session=author)[1]
        facts.extend(event for event in page["events"]
                     if event["objects"].get("account") == account_id and event["objects"].get("offer") == offer)
        if not page["events"]:
            break
        cursor = page["nextCursor"]
    visit = next(event for event in facts if event["type"] == "offer.opened"
                 and event["objects"].get("linkSource") == source)
    checkout, payment, purchase = (
        [event for event in facts if event["type"] == kind and event["objects"].get("order") == order]
        for kind in ("checkout.started", "payment.confirmed", "purchase.confirmed")
    )
    assert len(checkout) == len(payment) == len(purchase) == 1
    assert facts.index(visit) < facts.index(checkout[0]) < facts.index(purchase[0])


def purchase(targets, *, standalone=False, entry_contact=None):
    api=status["project"]+"-api-1"
    email,author=account()
    buyer_email,buyer=account()
    output("docker","exec","-i",api,"node","dist/apps/server/author.js","grant",data=email)
    def course(action,**kw):return expect(200,"courses",dict(action=action,**kw),author)[1]
    cid=course("create",title="Основы композиции")["id"]
    mid=course("addLesson",courseId=cid,version=1,title="Ритм",text="Упражнение",publish=True)["materialId"]
    course("publishProgramme",courseId=cid,version=2)
    parts=[dict(kind="course",title="Основы композиции",id=cid,days=None)]+[dict(kind="community",title=t["title"],id=t["id"],days=30) for t in targets]
    if standalone: parts = parts[1:]
    offer=publish_test_offer(dict(title="Курс и сообщества",amount=38000,parts=parts),author)["id"]
    source = marked_offer(author, entry_contact, offer, buyer) if entry_contact is not None else None
    order=str(uuid4())
    expect(200,"commerce/orders",dict(id=order,offer=offer),buyer)
    from support_bank_fixture import attempt, notify, order_row, setup
    setup()
    payment = attempt(buyer, order, 38000, "test")
    returning = web + "/orders/" + order + "?return=payment"

    def order_page():
        return urlopen(Request(returning, headers={"Cookie": buyer}))
    if entry_contact is not None:
        status_path = "commerce/orders/" + order + "/status"
        expect(401, status_path)
        assert expect(200, status_path, session=buyer)[1] == {"state": "awaiting"}
        with order_page() as response:
            assert "Оплата не завершена" in response.read().decode()
        assert notify(payment, state="failed") == (200, "OK")
        assert expect(200, status_path, session=buyer)[1] == {"state": "failed"}
        with order_page() as response:
            assert "Попробовать ещё раз" in response.read().decode()
        payment = attempt(buyer, order, 38000, "test")
    assert notify(payment) == (200, "OK")
    if entry_contact is not None:
        assert notify(payment) == (200, "OK")
    wait(lambda: order_row(buyer, order)["issued"])
    if entry_contact is not None:
        assert expect(200, status_path, session=buyer)[1] == {"state": "issued"}
        assert order_row(buyer, order)["payments"] == 1
        confirmed_marked_order(author, expect(200, "account", session=buyer)[1]["accountId"], source, offer, order)
        assert order_row(buyer, order)["receipt"] == "pending"
        with order_page() as response:
            assert response.geturl() == web + "/courses/" + cid + "?published=1"
            assert "Ритм" in response.read().decode()
        assert notify(payment, state="receipt", receipt={
            "kind": "payment", "status": "issued", "id": "synthetic-67", "url": None,
        }) == (200, "OK")
        with urlopen(Request(web + "/orders/" + order, headers={"Cookie": buyer})) as response:
            assert "Чек готов" in response.read().decode()
    expect(403 if standalone else 200,f"courses/{cid}/lessons/{mid}",session=buyer)
    output("docker","exec","-i",api,"node","dist/apps/server/author.js","revoke",data=email)
    return buyer_email,buyer,cid,mid,order

def submit_join(url,person,update,chat,*,date=None):
    event=dict(event=dict(date=int(time.time()) if date is None else date,chat=dict(id=int(chat)),from_=dict(id=person,is_bot=False),invite_link=dict(invite_link=url)),updateId=update)
    event["event"]["from"]=event["event"].pop("from_")
    return submit_event(event)

def submit_membership(chat,person,update,url=None):
    membership=dict(chat={"id":int(chat)},date=int(time.time()),old_chat_member={"status":"left","user":{"id":person}},
                    new_chat_member={"status":"member","user":{"id":person}})
    if url is not None:membership["invite_link"]={"invite_link":url}
    return submit_event(dict(membership=membership, updateId=update))

def submit_event(event):
    script="""const r=await fetch(new URL('/internal/community/join',process.env.API_URL),{method:'POST',headers:{Authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,'Content-Type':'application/json'},body:process.argv[1]});if(!r.ok)throw new Error('request rejected');console.log(await r.text());"""
    return json.loads(output("docker","exec",bot,"node","--input-type=module","-e",script,json.dumps(event)))["handled"]
