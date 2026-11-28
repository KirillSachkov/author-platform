"""Drive monthly checkout, the scheduled worker and signed bank notifications."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import hmac
import json
import os
from pathlib import Path
import time
from urllib.request import Request, urlopen
from uuid import uuid4
from cabinet_fixture import account, expect, output, revision, sql, status, web
from community_purchase import wait

profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TBANK_URL"] == "http://api:9866/v2" and profile["TEST_BANK_URL"] == "http://api:9866/test"
container = status["project"] + "-api-1"
exec_api = ["docker", "exec", container]
output("docker","exec","-i",container,"sh","-c","cat > /tmp/renewal-bank.mjs",data=Path(__file__).with_name("commerce-bank-fixture.mjs").read_text())
output("docker","exec","-d",container,"node","/tmp/renewal-bank.mjs")
email, author = account()
role = ["docker","exec","-i",container,"node","dist/apps/server/author.js"]
output(*role,"grant",data=email)
club = "00000000-0000-4000-8000-000000000040"
checks = {}

def call(route, session, body=None):
    return expect(200, "commerce/" + route, body, session)[1]

def tariff(amount, months):
    return call("offers",author,dict(title="Мастерская цвета",amount=amount,parts=[dict(kind="club",id=club,title="Мастерская",months=months,days=None)]))["id"]

def notify(attempt, reference, amount, state, **extra):
    event=dict(TerminalKey=profile["TBANK_TERMINAL"],OrderId=attempt,PaymentId=reference,Amount=amount,Status=state,Success=True,**extra)
    signed=dict(**event,Password=profile["TBANK_PASSWORD"])
    event["Token"]=sha256("".join("true" if signed[k] is True else str(signed[k]) for k in sorted(signed)).encode()).hexdigest()
    with urlopen(Request(web+"/billing/tbank/notification",data=json.dumps(event).encode(),headers={"Content-Type":"application/json"})) as response:
        assert response.read()==b"OK"

def checkout(buyer,offer):
    order=str(uuid4())
    call("orders",buyer,dict(id=order,offer=offer))
    return order

def parent(amount,buyer=None):
    buyer=buyer or account()[1]
    offer=tariff(amount,1)
    o=checkout(buyer,offer)
    date=call("offers/"+offer,buyer)["offers"][0]["clubExpiry"][:10]
    consent=dict(mode="monthly-card",amount=amount,nextDate=date)
    for body in [dict(connection="test",consent=consent),dict(connection="tbank"),dict(connection="tbank",consent=dict(consent,amount=amount+1))]:
        expect(409,"commerce/attempts",dict(order=o,**body),buyer)
    body=dict(order=o,connection="tbank",consent=consent)
    a,ref=call("attempts",buyer,body)["url"].split("/")[-2:]
    if amount==41008:
        call("subscription/cancel",buyer,dict(id=a))
        expect(409,"commerce/attempts",body,buyer)
        notify(a,ref,amount,"REJECTED")
        return parent(41009,buyer)
    notify(a,ref,amount,"CONFIRMED")
    assert call("subscription",buyer)["state"]=="pending"
    notify(a,ref,amount,"CONFIRMED",RebillId=ref)
    assert call("subscription",buyer)["state"]=="active"
    assert sql("SELECT count(*) FROM commerce_club_consents WHERE parent_attempt=:'a' AND agreed_date=:'d' AND amount=:'v' AND parent_payment=:'r' AND rebill_id=:'r'",a=a,d=date,v=amount,r=ref)=="1"
    return buyer,a,ref,o

def due(a):
    sql("UPDATE commerce_club_consents SET next_due=now()-interval '1 second' WHERE parent_attempt=:'a'",a=a)

def child(a):
    return sql("SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'a' ORDER BY due DESC LIMIT 1",a=a)

def log(a):
    raw=output(*exec_api,"sh","-c",'test ! -f "/tmp/renewal-$1.jsonl" || cat "/tmp/renewal-$1.jsonl"',"_",a)
    return [json.loads(x) for x in raw.splitlines()]

def charged(a):
    return any(e["action"]=="charge" for e in log(a))

def assert_period(a,parent_order):
    assert sql("""SELECT count(*) FROM commerce_attempts a JOIN access_purchase_rights r ON r.purchase_id=a.order_id AND r.kind='club'
    JOIN access_purchase_rights p ON p.purchase_id=:'p' AND p.kind='club' WHERE a.id=:'a' AND r.expires_at=p.expires_at+interval '1 month'""",a=a,p=parent_order)=="1"

def prepay(buyer):
    o=checkout(buyer,tariff(41600,6))
    a,ref=call("attempts",buyer,dict(order=o,connection="test"))["url"].split("/")[-2:]
    def settle(state):
        raw=json.dumps(dict(id=a,reference=ref,amount=41600,currency="RUB",state=state)).encode()
        signature=hmac.new(profile["TEST_BANK_SECRET"].encode(),raw,"sha256").hexdigest()
        with urlopen(Request(web+"/integrations/payments/test",data=raw,headers={"X-Payment-Signature":signature,"Content-Type":"application/json"})) as r:assert r.read()==b"OK"
    return o,settle

def confirm_late(a):
    output(*exec_api,"touch","/tmp/resolve-"+a)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=a)
    wait(lambda:sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=a)=="paid")

try:
    for amount in (41001,41002,41003,41004,41005,41006,41007,41008):
        buyer, a, ref, order = parent(amount)
        with urlopen(Request(web+"/club",headers={"Cookie":buyer})) as r: assert "Отключить автопродление" in r.read().decode()
        expect(404,"commerce/subscription/cancel",dict(id=a),author)
        if amount==41008:
            _,settle=prepay(buyer);settle("paid")
            due(a)
            time.sleep(3)
            assert call("subscription",buyer)["state"]=="prepaid" and not child(a)
            checks["prepaid_before_dispatch"]=True
            continue
        due(a)
        if amount==41001:
            script="const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');await Promise.all([processPurchases(),processPurchases()]);"
            output(*exec_api,"node","--input-type=module","-e",script)
        renewal=wait(lambda:child(a))
        if amount==41005:
            wait(lambda:log(renewal))
            call("subscription/cancel",buyer,dict(id=a))
            time.sleep(5)
            assert not charged(renewal)
            assert call("subscription",buyer)["state"]=="cancelled"
            checks["cancel_before_charge"]=True
            continue
        wait(lambda:charged(renewal),timeout=45)
        if amount==41002:
            wait(lambda:call("subscription",buyer)["state"]=="declined")
            assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=renewal)=="0"
            wait(lambda:sql("SELECT declined_notified FROM commerce_club_consents WHERE parent_attempt=:'a'",a=a)=="t")
            # Move the expired period back on this isolated account and pay after the lapse.
            sql("UPDATE access_club_periods SET paid_at=now()-interval '2 months' WHERE purchase_id=:'o'; UPDATE access_purchase_rights SET expires_at=now()-interval '1 month' WHERE purchase_id=:'o'",o=order)
            assert not expect(200,"courses/club",session=buyer)[1]["expires"]
            new,settle=prepay(buyer);settle("paid")
            assert sql("SELECT r.expires_at=p.paid_at+interval '6 months' FROM access_purchase_rights r JOIN commerce_purchases p ON p.order_id=r.purchase_id WHERE p.order_id=:'o' AND r.kind='club'",o=new)=="t"
            sql("UPDATE commerce_club_reminders SET expires_at=now()+interval '1 day' WHERE order_id=:'o'",o=new)
            wait(lambda:sql("SELECT sent FROM commerce_club_reminders WHERE order_id=:'o'",o=new)=="t")
            checks["definitive_decline_and_manual_return"]=True
        elif amount in (41004,41006):
            if amount==41004:
                call("subscription/cancel",buyer,dict(id=a))
            else:
                before=call("subscription",buyer)
                _,settle=prepay(buyer);settle("failed")
                assert call("subscription",buyer)==before
                _,settle=prepay(buyer);settle("paid")
                assert call("subscription",buyer)["state"]=="prepaid"
            if amount==41004:
                output("docker","restart",status["project"]+"-worker-1")
            confirm_late(renewal)
            assert call("subscription",buyer)["state"]==("cancelled" if amount==41004 else "prepaid")
            checks["late_after_"+str(amount)]=True
        else:
            wait(lambda:sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=renewal)=="paid")
            assert_period(renewal,order)
        assert log(renewal)==[dict(action="init",type="R",amount=amount),dict(action="charge",binding=ref,amount=amount)]
        assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'a'",a=a)=="1"
        if amount!=41002:
            external=sql("SELECT external_id FROM commerce_attempts WHERE id=:'a'",a=renewal)
            with ThreadPoolExecutor(2) as jobs:
                list(jobs.map(lambda _:notify(renewal,external,amount,"CONFIRMED"),range(2)))
            assert sql("SELECT count(*) FROM commerce_purchases p JOIN commerce_attempts a ON a.order_id=p.order_id WHERE a.id=:'a'",a=renewal)=="1"
        if amount==41007:
            next_order,settle=prepay(buyer);settle("paid")
            assert sql("""SELECT r.expires_at=c.expires_at+interval '6 months' FROM access_purchase_rights r
                JOIN commerce_attempts a ON a.id=:'a' JOIN access_purchase_rights c ON c.purchase_id=a.order_id AND c.kind='club'
                WHERE r.purchase_id=:'o' AND r.kind='club'""",a=renewal,o=next_order)=="t"
        if amount==41001:
            notify(a,ref,amount,"REFUNDED")
            assert call("subscription",buyer)["state"]=="active"
            expect(200,"support",dict(action="refund",connection="tbank",external_id=ref),author)
            assert call("subscription",buyer)["state"]=="refunded"
            assert sql("""SELECT r.expires_at=p.paid_at+interval '1 month' FROM access_purchase_rights r
                JOIN commerce_purchases p ON p.order_id=r.purchase_id JOIN commerce_attempts a ON a.order_id=p.order_id
                WHERE a.id=:'a' AND r.kind='club' AND r.revoked_at IS NULL""",a=renewal)=="t"
            checks["refund_preserved_renewal"]=True
        checks[str(amount)]=dict(parent=log(a)[0]["type"],chargeCount=1)
finally:
    output(*role,"revoke",data=email)
report=Path(".evidence")/("stand-"+revision)/"club-renewals.json"
report.parent.mkdir(parents=True,exist_ok=True)
actual="На управляемом банке проверены согласие, однократное списание, отмена, сверка потерянного ответа, отказ с ручной оплатой и переход на предоплату."
report.write_text(json.dumps(dict(revision=revision,result="passed",provider="controlled",scenarios=checks),ensure_ascii=False,indent=2))
entry=Path(".evidence/feature-checks/41.json")
entry.parent.mkdir(parents=True,exist_ok=True)
history=json.loads(entry.read_text()) if entry.exists() else {"evidence":[]}
history["evidence"].append(dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),result="passed",provider="controlled",actual=actual,reference=report.name))
entry.write_text(json.dumps(history,ensure_ascii=False,indent=2))
print("PASS",revision,actual)
