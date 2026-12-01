"""One-time purchase through the public site on an isolated PostgreSQL stand."""
from cabinet_fixture import publish_test_offer, accepted_purchase
from identity_fixture import account, expect, web
from urllib.request import urlopen

with urlopen(web + "/offers") as response:
    assert "Предложения" in response.read().decode()
expect(401, "commerce/orders")

from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import hmac, json, os, subprocess, time
from pathlib import Path
from urllib.request import Request
from urllib.error import HTTPError
from uuid import uuid4
from identity_fixture import api, cookie, output, sql, status

profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TBANK_URL"] == "http://api:9866/v2" and profile["TEST_BANK_URL"] == "http://api:9866/test"
container = status["project"]+"-api-1"
worker = status["project"]+"-worker-1"
fixture = Path(__file__).with_name("commerce-bank-fixture.mjs").read_text()
output("docker","exec","-i",container,"sh","-c","cat > /tmp/bank-fixture.mjs",data=fixture)
output("docker","exec","-d",container,"node","/tmp/bank-fixture.mjs")
def wait(check):
    for _ in range(160):
        result = check()
        if result: return result
        time.sleep(.3)
    raise AssertionError("Timed out waiting for " + check.__name__)

def call(path, body, session):
    return expect(200, "commerce/"+path, body, session)[1]

def notify(method, body, *, invalid=False):
    headers = {"Content-Type":"application/json"}
    if method == "tbank":
        fields = {**body, "Password":profile["TBANK_PASSWORD"]}
        values = "".join(str(fields[k]).lower() if isinstance(fields[k],bool) else str(fields[k]) for k in sorted(fields))
        body = {**body,"Token":"invalid" if invalid else sha256(values.encode()).hexdigest()}
    data=json.dumps(body).encode()
    if method == "test":
        headers["X-Payment-Signature"]=hmac.new(profile["TEST_BANK_SECRET"].encode(),data,sha256).hexdigest()
    req=Request(web+("/billing/tbank/notification" if method=="tbank" else "/integrations/payments/test"),data=data,headers=headers)
    try: response=urlopen(req)
    except HTTPError as e: response=e
    with response: return response.status,response.read().decode()

email,author=account()
buyer_email,buyer=account()
_,other=account()
role=["docker","exec","-i",container,"node","dist/apps/server/author.js"]
output(*role,"grant",data=email)
# Direct API ingress must classify malformed JSON from an authenticated author.
raw_status = output("docker", "exec", "-i", container, "node", "--input-type=module", "-e",
    """const chunks=[]; for await (const b of process.stdin) chunks.push(b);
    const r=await fetch('http://localhost:8080/api/v1/commerce/offers',{
      method:'POST',headers:{cookie:Buffer.concat(chunks).toString(),'content-type':'application/json'},body:'{'});
    console.log(r.status);""", data=author)
assert raw_status == "400", raw_status

def course(action,**fields):
    return expect(200,"courses",dict(action=action,**fields),author)[1]
cid=course("create",title="Основы композиции")["id"]
mid=course("addLesson",courseId=cid,version=1,title="Ритм",text="Упражнение",publish=True)["materialId"]
course("publishProgramme",courseId=cid,version=2)
part=dict(kind="course",title="Основы композиции",id=cid,days=None)
group=dict(kind="community",title="Практикум",id=str(uuid4()),days=30)
conditions=dict(title="Курс с практикумом",amount=36000,parts=[part,group])
large_title="界"*200
large=call("offers",dict(title=large_title,amount=100,parts=[
    dict(kind="community",title=large_title,id=str(uuid4()),days=None) for _ in range(50)]),author)
assert len(next(o["parts"] for o in call("offers",None,author)["offers"] if o["id"]==large["id"]))==50
offer=call("offers",conditions,author)["id"]
unconfigured=call("offers/"+offer,None,buyer)["offers"][0]
assert unconfigured["methods"]==[] and "purchaseQuote" not in unconfigured
from cabinet_fixture import configure_purchase
configure_purchase(offer,conditions["amount"],author)
order=str(uuid4())
reserve=dict(id=order,offer=offer)
assert call("orders",reserve,buyer)==call("orders",reserve,buyer)=={"id":order}
def attempt(connection, target=None):
    return dict(order=target or order,connection=connection,**accepted_purchase(target or order,buyer))
expect(409,"commerce/attempts",dict(order=order,connection="test"),buyer)
assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=order)=="0"
# Historical open bank form must reconcile before the order can acquire new evidence.
legacy=str(uuid4())
call("orders",dict(id=legacy,offer=offer),other)
sql("""INSERT INTO commerce_attempts(order_id,connection,method,status,payment_url)
 VALUES(:'o','test','test-once','pending','https://bank.example.test/legacy')""",o=legacy)
assert expect(200,"commerce/orders/"+legacy+"/status",session=other)[1]=={"state":"unknown"}
expect(409,"commerce/attempts",dict(order=legacy,connection="test",**accepted_purchase(legacy,other)),other)
sql("UPDATE commerce_attempts SET status='failed' WHERE order_id=:'o'",o=legacy)
assert expect(200,"commerce/orders/"+legacy+"/status",session=other)[1]=={"state":"failed"}
assert sql("SELECT count(*) FROM commerce_purchase_acceptances WHERE order_id=:'o'",o=legacy)=="0"
expect(409,"commerce/attempts",attempt("test"),other)
# Two tabs have distinct order IDs for the same course. Exactly one reaches the bank.
tab=str(uuid4())
call("orders",dict(id=tab,offer=offer),buyer)
with ThreadPoolExecutor(2) as pool:
    replies=list(pool.map(lambda target: api("commerce/attempts",attempt("tbank",target),buyer),[order,tab]))
assert sorted(r[0] for r in replies)==[200,409]
order,stale=(order,tab) if replies[0][0]==200 else (tab,order)
assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id IN (:'a',:'b')",a=order,b=stale)=="1"
a,ref=call("attempts",attempt("tbank"),buyer)["url"].split("/")[-2:]
expect(409,"commerce/attempts",attempt("test",order),buyer)
# A late callback on a previously declined form can still record a second monetary fact.
prior=attempt("test")
original=call("offers/"+offer,None,buyer)["offers"][0]["purchaseQuote"]
terms={k:v for k,v in original.items() if k not in ("edition","digest","token")}
terms.update(url="https://example.test/legal/purchase/v2",text="Синтетическая редакция 2",label="Принимаю тестовую редакцию 2")
route="commerce/offers/"+offer+"/purchase-terms"
expect(403,route,dict(edition=2,terms=terms),buyer)
expect(400,route,dict(edition=2**31,terms=terms),author)
expect(400,route,dict(edition=2,terms={**terms,"text":"   "}),author)
assert call("offers/"+offer,None,buyer)["offers"][0]["purchaseQuote"]==original
call("offers/"+offer+"/purchase-terms",dict(edition=2,terms=terms),author)
assert accepted_purchase(order,buyer)["purchaseAcceptance"]==original["token"]
assert call("attempts",attempt("tbank"),buyer)["url"].split("/")[-2:]==[a,ref]
sql("UPDATE commerce_attempts SET status='failed',recheck_order=false WHERE id=:'id'",id=a)
expect(409,"commerce/attempts",prior,buyer)
assert sql("SELECT count(*) FROM commerce_purchase_acceptances WHERE order_id=:'o'",o=order)=="1"
b,second_ref=call("attempts",attempt("test"),buyer)["url"].split("/")[-2:]
support=expect(200,"support",dict(action="read",id=order),author)[1]
assert [item["acceptance"]["parts"] for item in support["attempts"]]==[conditions["parts"]]*2
assert [item["acceptance"]["edition"] for item in support["attempts"]]==[1,2]
assert ref==second_ref
assert sql("""SELECT string_agg(s.snapshot->'quote'->>'edition',',' ORDER BY a.created_at)
  FROM commerce_attempts a JOIN commerce_purchase_acceptances s ON s.id=a.acceptance_id
  WHERE a.order_id=:'o'""",o=order)=="1,2"
confirm=dict(OrderId=a,Amount=36000,PaymentId=ref,TerminalKey=profile["TBANK_TERMINAL"],Success=True,Status="CONFIRMED")
assert notify("tbank",confirm,invalid=True)[0]==400
assert notify("tbank",{**confirm,"Amount":1})[0]==400
assert notify("tbank",{**confirm,"Status":"AUTHORIZED"})==(200,"OK")
def current_order(): return next(row for row in call("orders",None,buyer) if row["id"]==order)
assert not current_order()["paid"]
assert {o["id"] for o in call("orders",None,other)}=={legacy}
expect(403,"commerce/payments",session=buyer)
chaos=status["mailboxUrl"]+"/api/v1/chaos"
with urlopen(chaos) as r: before=json.load(r)
def mail_config(value):
    with urlopen(Request(chaos,method="PUT",data=json.dumps(value).encode(),headers={"Content-Type":"application/json"})) as r: assert r.status==200
mail_config({"Recipient":{"ErrorCode":451,"Probability":100}})
output("docker","stop",worker)
try:
    event=dict(id=b,reference=ref,amount=36000,currency="RUB",state="paid")
    assert notify("test",event)==(200,"OK")
    with ThreadPoolExecutor(2) as pool:
        assert list(pool.map(lambda _:notify("tbank",confirm),range(2)))==[(200,"OK")]*2
    assert notify("tbank",{**confirm,"Status":"AUTHORIZED"})==(200,"OK")
    row=current_order()
    assert row["paid"] and not row["issued"] and row["payments"]==2
    output("docker","start",worker)
    wait(lambda: current_order()["issued"])
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o' AND ((kind='course' AND expires_at IS NULL) OR (kind='community' AND expires_at=(SELECT paid_at+interval '30 days' FROM commerce_purchases WHERE order_id=:'o')))",o=order)=="2"
    wait(lambda:sql("SELECT mail_after>now() AND mail_state='pending' FROM commerce_purchases WHERE order_id=:'o'",o=order)=="t")
    expect(200,f"courses/{cid}/lessons/{mid}",session=buyer)
    facts=[f for f in call("payments",None,author) if f["order_id"]==order]
    assert {f["connection"] for f in facts}=={"test","tbank"} and len(facts)==2
finally:
    output("docker","start",worker)
    mail_config(before)
def inbox():
    with urlopen(status["mailboxUrl"]+"/api/v1/messages") as r:return json.load(r)["messages"]
def message():
    return next((m for m in inbox() if m["Subject"]=="Покупка доступна" and m["To"][0]["Address"]==buyer_email),None)
msg=wait(message)
with urlopen(status["mailboxUrl"]+"/api/v1/message/"+msg["ID"]) as r: assert web+"/orders/"+order in json.load(r)["Text"]
expect(200,"auth/request-code",{"email":buyer_email})
otp=next(m for m in inbox() if m["Subject"]=="Код входа в кабинет" and m["To"][0]["Address"]==buyer_email)
import re
with urlopen(status["mailboxUrl"]+"/api/v1/message/"+otp["ID"]) as r: code=re.search(r"\b\d{6}\b",json.load(r)["Text"]).group()
second=cookie(expect(200,"auth/sign-in",{"email":buyer_email,"code":code})[0])
with urlopen(Request(web+"/orders/"+order,headers={"Cookie":second})) as r: assert "/courses/"+cid+"?published=1" in r.read().decode()
def destination():
    return call("offers/"+offer,None,buyer)["offers"][0]
# Legacy snapshots may preserve the original spelling of a UUID.
sql("""UPDATE commerce_offers SET parts=jsonb_set(parts,'{0,id}',to_jsonb(upper(parts->0->>'id'))) WHERE id=:'id';
    UPDATE commerce_orders SET parts=jsonb_set(parts,'{0,id}',to_jsonb(upper(parts->0->>'id'))) WHERE id=:'o'""",id=offer,o=stale)
expect(409,"commerce/orders",dict(id=str(uuid4()),offer=offer.upper()),buyer)
assert destination()["openCourse"]==cid and not destination().get("groupSupport")
expect(409,"commerce/orders",dict(id=str(uuid4()),offer=offer),buyer)
expect(409,"commerce/attempts",attempt("test",stale),buyer)
# The union of an active course and another tab's pending course covers a two-course offer.
extra={**part,"id":course("create",title="Цвет")["id"]}
extra_offer=publish_test_offer({**conditions,"parts":[extra]},author)["id"]
mixed_offer=publish_test_offer({**conditions,"parts":[part,extra]},author)["id"]
extra_order,mixed_order=str(uuid4()),str(uuid4())
for oid,fid in [(extra_order,extra_offer),(mixed_order,mixed_offer)]:
    call("orders",dict(id=oid,offer=fid),buyer)
call("attempts",attempt("test",extra_order),buyer)
expect(409,"commerce/attempts",attempt("test",mixed_order),buyer)
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'o' AND kind='community'",o=order)
assert destination()["groupSupport"]
expect(409,"commerce/attempts",attempt("test",stale),buyer)
# An independent active group covers the expired component on its original basis.
basis=str(uuid4())
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) SELECT :'id',account_id,kind,target_id FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='community'",id=basis,o=order)
assert not destination().get("groupSupport")
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'o' AND kind='course'",o=order)
assert "openCourse" not in destination()
assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=stale)=="0"
proof=Path(".evidence")/("stand-"+status["revision"])/"purchase-overlap.json"
proof.parent.mkdir(parents=True,exist_ok=True)
proof.write_text(json.dumps(dict(revision=status["revision"], concurrentStatuses=sorted(r[0] for r in replies),
    concurrentAttempts=1, staleOrderAttempts=0, fullAccess="course", courseOnly="course-and-support",
    independentGroup="course", expiredCourse="checkout"),indent=2))
lost_offer=publish_test_offer({**conditions,"amount":36001},author)["id"]
lost=str(uuid4())
call("orders",dict(id=lost,offer=lost_offer),buyer)
expect(503,"commerce/attempts",attempt("tbank",lost),buyer)
expect(409,"commerce/attempts",attempt("test",lost),buyer)
wait(lambda:any(o["id"]==lost and o["issued"] and o["payments"]==2 for o in call("orders",None,buyer)))
_,buyer=account()
late_offer=publish_test_offer({**conditions,"amount":36003},author)["id"]
late=str(uuid4())
call("orders",dict(id=late,offer=late_offer),buyer)
reference=call("attempts",attempt("tbank",late),buyer)["url"].rsplit("/",1)[-1]
def advance_recheck():
    sql("UPDATE commerce_attempts SET checked_at=now()-interval '7 hours' WHERE order_id=:'o'",o=late)
def paid_count(n):
    return any(o["id"]==late and o["issued"] and o["payments"]==n for o in call("orders",None,buyer))
advance_recheck()
wait(lambda:paid_count(1))
output("docker","exec",container,"touch","/tmp/discover-"+reference)
advance_recheck()
wait(lambda:sql("SELECT recheck_order AND checked_at>now()-interval '1 minute' FROM commerce_attempts WHERE order_id=:'o'",o=late)=="t")
assert paid_count(1)
output("docker","exec",container,"touch","/tmp/confirm-"+reference)
advance_recheck()
wait(lambda:paid_count(2))
# A reversal establishes the state of one ID. Keep retries blocked while CheckOrder is unavailable.
_,buyer=account()
reversed_offer=publish_test_offer({**conditions,"amount":36004},author)["id"]
rev=str(uuid4())
call("orders",dict(id=rev,offer=reversed_offer),buyer)
aid,ref=call("attempts",attempt("tbank",rev),buyer)["url"].split("/")[-2:]
# A backlog of cold paid attempts must progress alongside an active attempt.
backlog="history-"+str(uuid4())+"-"
sql("INSERT INTO commerce_attempts(order_id,connection,method,external_id,status,checked_at) SELECT :'o','tbank','card',:'prefix'||n,'paid',now()-interval '30 days' FROM generate_series(1,40) n",o=rev,prefix=backlog)
sql("UPDATE commerce_attempts SET checked_at=now()-interval '7 hours' WHERE id=:'id'",id=aid)
wait(lambda:sql("SELECT status='unknown' AND recheck_order FROM commerce_attempts WHERE id=:'id'",id=aid)=="t")
assert int(sql("SELECT count(*) FROM commerce_attempts WHERE starts_with(external_id,:'prefix') AND checked_at<now()-interval '1 day'",prefix=backlog)) in range(1,40)
sql("DELETE FROM commerce_attempts WHERE starts_with(external_id,:'prefix')",prefix=backlog)
assert notify("tbank",{**confirm,"OrderId":aid,"PaymentId":ref,"Amount":0,"Status":"REVERSED"})==(200,"OK")
expect(409,"commerce/attempts",attempt("test",rev),buyer)
output("docker","exec",container,"touch","/tmp/list-"+ref)
sql("UPDATE commerce_attempts SET checked_at=now()-interval '7 hours' WHERE id=:'id'",id=aid)
wait(lambda:sql("SELECT status='failed' AND NOT recheck_order FROM commerce_attempts WHERE id=:'id'",id=aid)=="t")
assert call("attempts",attempt("test",rev),buyer)["url"]
_,buyer=account()
missing_offer=publish_test_offer({**conditions,"amount":36002},author)["id"]
missing=str(uuid4())
call("orders",dict(id=missing,offer=missing_offer),buyer)
expect(503,"commerce/attempts",attempt("test",missing),buyer)
expect(409,"commerce/attempts",attempt("tbank",missing),buyer)
# Move the reconciliation clock forward for this isolated attempt.
sql("UPDATE commerce_attempts SET created_at=now()-interval '3 minutes',checked_at=now()-interval '1 minute' WHERE order_id=:'o'",o=missing)
wait(lambda:any(o["id"]==missing and o["state"]=="failed" for o in call("orders",None,buyer)))
assert call("attempts",attempt("tbank",missing),buyer)["url"].startswith("https://bank.example.test/")
output(*role,"revoke",data=email)
print("PASS",status["revision"],"two bank facts, duplicate and reordered callbacks, one purchase, PostgreSQL rights, worker restart, SMTP recovery, second browser session, CheckOrder/GetState")

from datetime import date
revision=status["revision"]
reference=f"stand-{revision}/commerce.json"
entry=dict(revision=revision,date=date.today().isoformat(),result="passed",provider="controlled",
           actual="Две попытки с одинаковым внешним номером дали два денежных факта и одну покупку. Проверены повтор, рестарт, сроки прав, задержка письма и сверка потерянного Init.",
           reference=reference)
report=Path(".evidence")/reference
report.parent.mkdir(parents=True,exist_ok=True)
accepted = json.loads(sql("""SELECT jsonb_agg(jsonb_build_object('edition',s.snapshot->'quote'->'edition',
 'text',s.snapshot->'quote'->'text','label',s.snapshot->'quote'->'label','digest',s.snapshot->'quote'->'digest',
 'action',s.action,'acceptedAt',s.accepted_at,'method',a.method) ORDER BY a.created_at)
 FROM commerce_attempts a JOIN commerce_purchase_acceptances s ON s.id=a.acceptance_id WHERE a.order_id=:'o'""",o=order))
assert [r['edition'] for r in accepted] == [1,2]
assert all(r['digest']==sha256(r['text'].encode()).hexdigest() and r['action']=='checkout-checkbox' for r in accepted)
(report.parent/'purchase-acceptance-101.json').write_text(json.dumps(dict(revision=revision,attempts=accepted,missingAcceptance=409,staleEdition=409),ensure_ascii=False,indent=2))
report.write_text(json.dumps(entry,ensure_ascii=False,indent=2))

# Publish only the commercial terms of this controlled fixture.
saved_terms = json.loads(sql("""
    SELECT jsonb_build_object('title', title, 'amount', amount, 'currency', currency,
                              'parts', parts)
    FROM commerce_orders WHERE id = :'order_id'
""", order_id=order))
assert saved_terms == {**conditions, "currency": "RUB"}
saved_terms["parts"] = [
    {key: part[key] for key in ("kind", "title", "days")}
    for part in saved_terms["parts"]
]
order_evidence = {"revision": revision, "provider": "controlled", "savedOrder": saved_terms}
(report.parent / "legal-81-order.json").write_text(
    json.dumps(order_evidence, ensure_ascii=False, indent=2)
)

registry=Path(".evidence/feature-checks/36.json")
record=json.loads(registry.read_text()) if registry.exists() else {"evidence":[],"ownerAcceptance":[]}
record["evidence"].append(entry)
temporary=registry.with_suffix(".tmp")
temporary.write_text(json.dumps(record,ensure_ascii=False,indent=2))
temporary.chmod(0o644)
temporary.replace(registry)
