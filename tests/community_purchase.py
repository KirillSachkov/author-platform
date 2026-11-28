"""Issue course and community rights through a synthetic, signed one-time payment."""
from cabinet_fixture import bot, account, expect, output, status, web
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4
import hmac, json, os, time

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

def purchase(targets, *, standalone=False):
    profile=dict(line.split("=",1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
    assert profile["TEST_BANK_URL"]=="http://api:9866/test"
    api=status["project"]+"-api-1"
    fixture=Path(__file__).with_name("commerce-bank-fixture.mjs").read_text()
    output("docker","exec","-i",api,"sh","-c","cat > /tmp/bank38.mjs",data=fixture)
    output("docker","exec","-d",api,"node","/tmp/bank38.mjs")
    email,author=account()
    buyer_email,buyer=account()
    output("docker","exec","-i",api,"node","dist/apps/server/author.js","grant",data=email)
    def course(action,**kw):return expect(200,"courses",dict(action=action,**kw),author)[1]
    cid=course("create",title="Основы композиции")["id"]
    mid=course("addLesson",courseId=cid,version=1,title="Ритм",text="Упражнение",publish=True)["materialId"]
    course("publishProgramme",courseId=cid,version=2)
    parts=[dict(kind="course",title="Основы композиции",id=cid,days=None)]+[dict(kind="community",title=t["title"],id=t["id"],days=30) for t in targets]
    if standalone: parts = parts[1:]
    offer=expect(200,"commerce/offers",dict(title="Курс и сообщества",amount=38000,parts=parts),author)[1]["id"]
    order=str(uuid4())
    expect(200,"commerce/orders",dict(id=order,offer=offer),buyer)
    url=expect(200,"commerce/attempts",dict(order=order,connection="test"),buyer)[1]["url"]
    attempt,ref=url.split("/")[-2:]
    data=json.dumps(dict(id=attempt,reference=ref,amount=38000,currency="RUB",state="paid")).encode()
    signature=hmac.new(profile["TEST_BANK_SECRET"].encode(),data,"sha256").hexdigest()
    with urlopen(Request(web+"/integrations/payments/test",data=data,headers={"Content-Type":"application/json","X-Payment-Signature":signature})) as response:assert response.status==200
    wait(lambda: any(o["id"]==order and o["issued"] for o in expect(200,"commerce/orders",session=buyer)[1]))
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
