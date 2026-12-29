"""Drive monthly checkout, the scheduled worker and signed bank notifications."""
from bank_server import start_bank
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import hmac
import json
import os
import subprocess
from pathlib import Path

from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4
from club_terms_fixture import configure_club, agree
from cabinet_fixture import account, expect, output, report, revision, sql, status, web
from community_purchase import wait

profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TBANK_URL"] == "http://api:9866/v2" and profile["TEST_BANK_URL"] == "http://api:9866/test"
container = status["project"] + "-api-1"
exec_api = ["docker", "exec", container]
start_bank(container)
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

addresses = {}
def parent(amount,buyer=None,settle=True):
    if not buyer:
        address,buyer=account()
        addresses[buyer]=address
    offer=tariff(amount,1)
    o=checkout(buyer,offer)
    quote=call("offers/"+offer,buyer)["offers"][0]
    date=quote["nextDate"]
    assert date==quote["clubExpiry"][:10]
    consent=dict(mode="monthly-card",amount=amount,nextDate=date)
    for body in [dict(connection="test",consent=consent),dict(connection="tbank"),dict(connection="tbank",consent=dict(consent,amount=amount+1))]:
        expect(409,"commerce/attempts",agree(buyer,dict(order=o,**body)),buyer)
    body=agree(buyer,dict(order=o,connection="tbank",consent=consent))
    a,ref=call("attempts",buyer,body)["url"].split("/")[-2:]
    if not settle: return buyer,a,ref,o
    if amount==41008:
        call("subscription/cancel",buyer,dict(id=a))
        expect(409,"commerce/attempts",body,buyer)
        notify(a,ref,amount,"REJECTED")
        wait(lambda:sql("SELECT status='failed' AND NOT recheck_order FROM commerce_attempts WHERE id=:'a'",a=a)=="t")
        return parent(41009,buyer)
    if amount==41007:
        output(*exec_api,"touch","/tmp/binding-"+a)
        sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=a)
        wait(lambda:call("subscription",buyer)["state"]=="active")
        return buyer,a,ref,o
    if amount==41003:
        # Fail the final schedule write inside confirmation, after the grant.
        sql("ALTER TABLE commerce_club_reminders ADD CONSTRAINT fixture_fail_reminder CHECK(order_id<>:'o') NOT VALID",o=o)
        try:
            try: notify(a,ref,amount,"CONFIRMED",RebillId=ref)
            except HTTPError as e: assert e.code >= 500
            else: raise AssertionError("confirmation survived an incomplete grant")
            assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=a)=="0"
            assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o'",o=o)=="0"
            assert call("subscription",buyer)["state"]=="pending"
        finally:
            sql("ALTER TABLE commerce_club_reminders DROP CONSTRAINT fixture_fail_reminder")
    notify(a,ref,amount,"CONFIRMED")
    assert call("subscription",buyer)["state"]=="binding_missing"
    with urlopen(Request(web+"/club",headers={"Cookie":buyer})) as r:
        assert "Банк пока не подтвердил привязку карты" in r.read().decode()
    notify(a,ref,amount,"AUTHORIZED",RebillId=ref)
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
    a,ref=call("attempts",buyer,agree(buyer,dict(order=o,connection="test")))["url"].split("/")[-2:]
    def settle(state):
        raw=json.dumps(dict(id=a,reference=ref,amount=41600,currency="RUB",state=state)).encode()
        signature=hmac.new(profile["TEST_BANK_SECRET"].encode(),raw,"sha256").hexdigest()
        with urlopen(Request(web+"/integrations/payments/test",data=raw,headers={"X-Payment-Signature":signature,"Content-Type":"application/json"})) as r:assert r.read()==b"OK"
    return o,settle

def worker_pass(count=1,disabled=False):
    script="""const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');
    await Promise.all(Array.from({length:%d},()=>processRenewal()));""" % count
    output(*exec_api,*(["env","BANK_DISABLED_METHODS=tbank"] if disabled else []),"node","--input-type=module","-e",script)

def received(buyer,subject,fragment):
    mailbox=status["mailboxUrl"]+"/api/v1/"
    with urlopen(mailbox+"messages?limit=200") as r:
        messages=json.load(r)["messages"]
    for m in messages:
        if m["Subject"]==subject and [p["Address"] for p in m["To"]]==[addresses[buyer]]:
            with urlopen(mailbox+"message/"+m["ID"]) as r:
                if fragment in json.load(r)["Text"]: return True
    return False

def expire_cancelled_form(old):
    output(*exec_api,"touch","/tmp/expire-"+old)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=old)
    wait(lambda:sql("SELECT status='failed' AND NOT recheck_order FROM commerce_attempts WHERE id=:'a'",a=old)=="t")
    output(*exec_api,"rm","/tmp/expire-"+old)

def refused(buyer):
    return addresses[buyer] in [d["person"]["email"] for d in report(author,"club")["declined"]]

def confirm_late(a):
    output(*exec_api,"touch","/tmp/resolve-"+a)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=a)
    wait(lambda:sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=a)=="paid")

try:
    configure_club(author)
    # A lost parent Init response can mean the bank never created the order.
    _,buyer=account()
    output(*exec_api,"rm","-f","/tmp/accept-parent-init")
    missing_offer=tariff(41020,1)
    missing_order=checkout(buyer,missing_offer)
    date=call("offers/"+missing_offer,buyer)["offers"][0]["clubExpiry"][:10]
    body=agree(buyer,dict(order=missing_order,connection="tbank",consent=dict(mode="monthly-card",amount=41020,nextDate=date)))
    assert expect(503,"commerce/attempts",body,buyer)[1]=={"error":"unavailable"}
    missing=sql("SELECT id FROM commerce_attempts WHERE order_id=:'o'",o=missing_order)
    assert log(missing)==[dict(action="init_rejected",amount=41020)]
    expect(409,"commerce/attempts",body,buyer)
    sql("UPDATE commerce_attempts SET created_at=now()-interval '3 minutes',checked_at='epoch' WHERE id=:'a'",a=missing)
    wait(lambda:sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=missing)=="failed")
    output(*exec_api,"touch","/tmp/accept-parent-init")
    retry=call("attempts",buyer,agree(buyer,body))["url"].split("/")[-2]
    assert retry!=missing
    checks["missing_parent_init"]=True

    _,lost_buyer=account()
    lost_offer=tariff(41026,1)
    lost_order=checkout(lost_buyer,lost_offer)
    lost_quote=call("offers/"+lost_offer,lost_buyer)["offers"][0]
    lost_body=agree(lost_buyer,dict(order=lost_order,connection="tbank",consent=dict(mode="monthly-card",amount=41026,nextDate=lost_quote["nextDate"])))
    assert expect(503,"commerce/attempts",lost_body,lost_buyer)[1]=={"error":"unavailable"}
    lost=sql("SELECT id FROM commerce_attempts WHERE order_id=:'o'",o=lost_order)
    output(*exec_api,"touch","/tmp/binding-"+lost)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=lost)
    wait(lambda:call("subscription",lost_buyer)["state"]=="active")
    assert log(lost)==[dict(action="init",type="1",amount=41026)]
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=lost_order)=="1"
    checks["accepted_parent_init_lost_response"]=True

    # No replacement while a cancelled bank form remains payable. A late
    # confirmation after an observed refusal must still preserve both grants.
    buyer,old,old_ref,old_order=parent(41024,settle=False)
    call("subscription/cancel",buyer,dict(id=old))
    alternative=tariff(41025,1)
    draft=checkout(buyer,alternative)
    date=call("offers/"+alternative,buyer)["offers"][0]["nextDate"]
    expect(409,"commerce/attempts",agree(buyer,dict(order=draft,connection="tbank",
        consent=dict(mode="monthly-card",amount=41025,nextDate=date))),buyer)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=draft)=="0"
    expire_cancelled_form(old)
    _,current,_,current_order=parent(41025,buyer)
    notify(old,old_ref,41024,"CONFIRMED",RebillId=old_ref)
    assert sql("""SELECT s.next_due=r.expires_at+interval '1 month' AND s.amount=41025
      FROM commerce_club_consents s,access_purchase_rights r
      WHERE s.parent_attempt=:'a' AND r.purchase_id=:'o' AND r.kind='club'""",a=current,o=current_order)=="t"
    assert call("subscription",buyer)["state"]=="active"
    checks["late_parent_extends_current_schedule"]=True

    # Incomplete lookup: a failed sibling cannot decline the actual parent.
    buyer,a,ref,_=parent(41022,settle=False)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=a)
    wait(lambda:sql("SELECT recheck_order FROM commerce_attempts WHERE id=:'a'",a=a)=="t")
    assert call("subscription",buyer)["state"]=="pending"
    output(*exec_api,"touch","/tmp/binding-"+a)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=a)
    wait(lambda:call("subscription",buyer)["state"]=="active")
    checks["partial_parent_decline"]=True

    for amount in (41001,41002,41003,41004,41005,41006,41007,41008):
        buyer, a, ref, order = parent(amount)
        with urlopen(Request(web+"/club",headers={"Cookie":buyer})) as r: assert "Отключить автопродление" in r.read().decode()
        expect(404,"commerce/subscription/cancel",dict(id=a),author)
        if amount==41008:
            _,settle=prepay(buyer);settle("paid")
            due(a)
            worker_pass(2)
            assert call("subscription",buyer)["state"]=="prepaid" and not child(a)
            checks["prepaid_before_dispatch"]=True
            continue
        if amount==41006:
            before=call("subscription",buyer)
            _,settle=prepay(buyer);settle("failed")
            assert call("subscription",buyer)==before
            prior,settle=prepay(buyer)
        if amount in (41001,41005):
            output("docker","stop","--time","1",status["project"]+"-worker-1")
        due(a)
        if amount==41001:
            # Simulate interrupted processes on both sides of Init. Fresh workers
            # share the same due period even with the terminal disabled for new sales.
            def isolated(source):
                output(*exec_api,"node","--input-type=module","-e",
                       "const r=await import('./dist/apps/server/modules/commerce/adapters/renewals.js');"+source)
            isolated("await Promise.all([r.reserveRenewal(process.env.TBANK_TERMINAL),r.reserveRenewal(process.env.TBANK_TERMINAL)])")
            attempt=child(a)
            sql("UPDATE commerce_club_renewals SET stage='initializing' WHERE attempt_id=:'a'",a=attempt)
            isolated("await r.prepareRenewal(process.env.TBANK_TERMINAL)")
            assert log(attempt)==[dict(action="init",type="R",amount=amount)]
            worker_pass(2,disabled=True)
            assert charged(attempt)
            output("docker","start",status["project"]+"-worker-1")
        if amount==41005:
            with ThreadPoolExecutor(1) as pool:
                dispatch=pool.submit(worker_pass)
                renewal=wait(lambda:child(a))
                wait(lambda:log(renewal))
                call("subscription/cancel",buyer,dict(id=a))
                output(*exec_api,"touch","/tmp/release-"+renewal)
                dispatch.result()
            assert sql("SELECT external_id FROM commerce_attempts WHERE id=:'a'",a=renewal)
            worker_pass(2)
            assert not charged(renewal)
            output("docker","start",status["project"]+"-worker-1")
            assert call("subscription",buyer)["state"]=="cancelled"
            sql("UPDATE commerce_club_reminders SET expires_at=now()+interval '1 day' WHERE order_id=:'o'",o=order)
            wait(lambda:received(buyer,"Скоро заканчивается доступ в клуб","Следующий период можно оплатить"))
            checks["cancel_before_charge"]=True
            continue
        renewal=wait(lambda:child(a))
        wait(lambda:charged(renewal),timeout=45)
        if amount==41002:
            wait(lambda:call("subscription",buyer)["state"]=="declined")
            assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=renewal)=="0"
            wait(lambda:received(buyer,"Банк отклонил оплату клуба","оплати новый период вручную"))
            # The author sees the refused renewal and when the paid place began.
            assert refused(buyer)
            place=report(author,"people",audience="club",query=addresses[buyer])["rows"][0]["club"]
            assert place["since"] and place["until"] and place["paid"]
            assert any(p["person"] and p["person"]["email"]==addresses[buyer] and not p["renewal"] for p in report(author,"sales")["payments"])
            # Move the expired period back on this isolated account and pay after the lapse.
            sql("UPDATE access_club_periods SET paid_at=now()-interval '2 months' WHERE purchase_id=:'o'; UPDATE access_purchase_rights SET expires_at=now()-interval '1 month' WHERE purchase_id=:'o'",o=order)
            assert not expect(200,"courses/club",session=buyer)[1]["expires"]
            new,settle=prepay(buyer);settle("paid")
            assert not refused(buyer), "a later payment closes the refused renewal"
            assert sql("SELECT r.expires_at=p.paid_at+interval '6 months' FROM access_purchase_rights r JOIN commerce_purchases p ON p.order_id=r.purchase_id WHERE p.order_id=:'o' AND r.kind='club'",o=new)=="t"
            sql("UPDATE commerce_club_reminders SET expires_at=now()+interval '1 day' WHERE order_id=:'o'",o=new)
            wait(lambda:received(buyer,"Скоро заканчивается доступ в клуб","Следующий период можно оплатить"))
            checks["definitive_decline_and_manual_return"]=True
        elif amount in (41004,41006):
            if amount==41004:
                call("subscription/cancel",buyer,dict(id=a))
            else:
                # No new checkout link, including a retry of the previous order.
                expect(409,"commerce/attempts",agree(buyer,dict(order=prior,connection="test")),buyer)
                assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=prior)=="1"
                settle("paid")
                assert call("subscription",buyer)["state"]=="prepaid"
            if amount==41004:
                output("docker","restart",status["project"]+"-worker-1")
            worker_pass(2)
            assert sum(e["action"]=="charge" for e in log(renewal))==1
            if amount==41004:
                # The bank confirms after the paid period has ended.
                sql("UPDATE access_purchase_rights SET expires_at=now()-interval '1 minute' WHERE purchase_id=:'o'",o=order)
            confirm_late(renewal)
            if amount==41004:
                assert sql("""SELECT w.renewed AND w.remind_after IS NULL FROM commerce_club_welcomes w
                    JOIN commerce_attempts a ON a.order_id=w.order_id WHERE a.id=:'a'""",a=renewal)=="t"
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
    address,buyer=account()
    addresses[buyer]=address
    prepaid,settle=prepay(buyer)
    settle("paid")
    buyer,parent_id,_,_=parent(41011,buyer)
    before=call("subscription",buyer)["next_due"]
    reference=next(p["external_id"] for p in call("payments",author) if p["order_id"]==prepaid)
    expect(200,"support",dict(action="refund",connection="test",external_id=reference),author)
    after=call("subscription",buyer)
    assert after["state"]=="active" and after["next_due"]<before
    assert datetime.fromisoformat(after["next_due"])==datetime.fromisoformat(expect(200,"courses/club",session=buyer)[1]["expires"])
    checks["refund_reschedules_monthly"]=True

    stalled,first,_,_=parent(41021)
    _,second,_,_=parent(41023)
    output("docker","stop","--time","1",status["project"]+"-worker-1")
    due(first)
    worker_pass()
    broken=child(first)
    assert log(broken)==[dict(action="init",type="R",amount=41021)]
    # The bank accepted Init, but every GetState on its discovered id is unavailable.
    sql("UPDATE commerce_club_renewals SET prepare_after='epoch' WHERE attempt_id=:'a'",a=broken)
    worker_pass()
    assert sql("SELECT recheck_order FROM commerce_attempts WHERE id=:'a'",a=broken)=="t"
    due(second)
    worker_pass()
    assert charged(child(second)) and not charged(broken)
    call("subscription/cancel",stalled,dict(id=first))
    output("docker","start",status["project"]+"-worker-1")
    checks["independent_queue_progress"]=True

    # Return to the same due instant after a late purchase and its approved refund.
    for expire in (False,True):
        buyer,old,old_ref,_=parent(41034,settle=False)
        call("subscription/cancel",buyer,dict(id=old))
        expire_cancelled_form(old)
        _,current,_,current_order=parent(41035,buyer)
        output("docker","stop","--time","1",status["project"]+"-worker-1")
        sql("""UPDATE access_club_periods SET paid_at=now()-interval '2 months' WHERE purchase_id=:'o';
            UPDATE access_purchase_rights r SET expires_at=p.paid_at+interval '1 month'
            FROM access_club_periods p WHERE p.purchase_id=r.purchase_id AND r.purchase_id=:'o';
            UPDATE commerce_club_consents SET next_due=(SELECT expires_at FROM access_purchase_rights
            WHERE purchase_id=:'o' AND kind='club') WHERE parent_attempt=:'a'""",o=current_order,a=current)
        isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
        deferred=child(current)
        notify(old,old_ref,41034,"CONFIRMED",RebillId=old_ref)
        if expire:
            output(*exec_api,"touch","/tmp/expire-"+deferred)
            sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=deferred)
            output("docker","start",status["project"]+"-worker-1")
            wait(lambda:sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=deferred)=="failed")
            assert call("subscription",buyer)["state"]=="active" and not charged(deferred)
            output("docker","stop","--time","1",status["project"]+"-worker-1")
        worker_pass(2)
        assert not charged(deferred)
        expect(200,"support",dict(action="refund",connection="tbank",external_id=old_ref),author)
        worker_pass(2)
        assert child(current)==deferred
        if expire:
            assert call("subscription",buyer)["state"]=="declined" and not charged(deferred)
        else:
            assert sum(e["action"]=="charge" for e in log(deferred))==1
        output("docker","start",status["project"]+"-worker-1")
    checks["refund_restores_reserved_date"]=True

    buyer,attempt,_,_=parent(41037)
    due(attempt)
    rejected=wait(lambda:child(attempt))
    wait(lambda:call("subscription",buyer)["state"]=="declined",timeout=50)
    assert sql("SELECT status='failed' AND external_id IS NULL AND cardinality(discovered)=2 FROM commerce_attempts WHERE id=:'a'",a=rejected)=="t"
    assert not charged(rejected)
    wait(lambda:received(buyer,"Банк отклонил оплату клуба","оплати новый период вручную"))
    parent(41038,buyer)
    checks["all_discovered_declined_without_primary"]=True

    buyer,conflict,_,_=parent(41036)
    output("docker","stop","--time","1",status["project"]+"-worker-1")
    due(conflict)
    isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL)")
    conflicting=child(conflict)
    foreign="7"+str(uuid4().int)[:18]
    sql("""INSERT INTO commerce_payments(connection,external_id,attempt_id,amount)
        SELECT 'tbank',:'ref',s.parent_attempt,s.amount FROM commerce_club_consents s WHERE s.parent_attempt=:'a'""",ref=foreign,a=old)
    output(*exec_api,"sh","-c",'echo "$1" > "/tmp/collision-$2"',"_",foreign,conflicting)
    worker_pass(2)
    assert log(conflicting)==[dict(action="init",type="R",amount=41036)]
    assert sql("SELECT external_id IS NULL AND discovered=ARRAY[:'ref'] FROM commerce_attempts WHERE id=:'a'",a=conflicting,ref=foreign)=="t"
    assert not charged(conflicting)
    call("subscription/cancel",buyer,dict(id=conflict))
    output("docker","start",status["project"]+"-worker-1")
    checks["init_reference_owned_by_another_payment"]=True

    # No signed notification arrives. An isolated bank customer links the
    # only confirmed payment to the card for this agreement.
    buyer,original,ref,order=parent(41061,settle=False)
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=original)
    wait(lambda:call("subscription",buyer)["state"]=="active")
    assert sql("""SELECT s.rebill_id=:'ref' AND s.last_four='6141'
      AND a.binding_customer IS NOT NULL AND a.binding_customer::text<>s.account_id
      FROM commerce_attempts a JOIN commerce_club_consents s ON s.parent_attempt=a.id WHERE a.id=:'a'""",a=original,ref=ref)=="t"
    due(original)
    wait(lambda:bool(child(original)) and charged(child(original)))
    renewed=child(original)
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=renewed)
    wait(lambda:sql("SELECT stage FROM commerce_club_renewals WHERE attempt_id=:'a'",a=renewed)=="closed")
    worker_pass(2)
    assert sum(e["action"]=="charge" for e in log(renewed))==1
    assert_period(renewed,order)
    checks["binding_recovered_without_callback"]=True

    buyer,original,ref,order=parent(41061,settle=False)
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=original)
    wait(lambda:call("subscription",buyer)["state"]=="active")
    notify(original,ref,41061,"AUTHORIZED",RebillId=str(int(ref)+1))
    assert call("subscription",buyer)["state"]=="cancelled"
    assert sql("SELECT issued AND revoked_at IS NULL FROM commerce_purchases WHERE order_id=:'o'",o=order)=="t"
    due(original)
    worker_pass(2)
    assert not child(original)
    checks["conflicting_binding_stops_renewal"]=True

    # A payment or a refund can commit after reservation but before Init.
    for cause in ("prepaid", "refunded"):
        buyer,original,ref,_=parent(41062)
        if cause=="prepaid": _,settle=prepay(buyer)
        output("docker","stop","--time","1",status["project"]+"-worker-1")
        due(original)
        isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL)")
        reserved=child(original)
        assert reserved and not log(reserved)
        if cause=="prepaid": settle("paid")
        else: expect(200,"support",dict(action="refund",connection="tbank",external_id=ref),author)
        assert call("subscription",buyer)["state"]==cause
        sql("UPDATE commerce_attempts SET created_at=now()-interval '3 minutes',checked_at='-infinity' WHERE id=:'a'",a=reserved)
        output("docker","start",status["project"]+"-worker-1")
        wait(lambda:sql("""SELECT a.status='failed' AND r.stage='closed' AND a.external_id IS NULL
          FROM commerce_attempts a JOIN commerce_club_renewals r ON r.attempt_id=a.id WHERE a.id=:'a'""",a=reserved)=="t")
        assert not log(reserved)
        checks[cause+"_before_renewal_init"]=True

    # Approved parent refund on either side of the dispatch marker.
    for already_sent in (False,True):
        buyer,parent_refund,parent_payment,parent_order=parent(41039)
        output("docker","stop","--time","1",status["project"]+"-worker-1")
        due(parent_refund)
        isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
        interrupted=child(parent_refund)
        if already_sent:
            worker_pass()
            assert sum(e["action"]=="charge" for e in log(interrupted))==1
        expect(200,"support",dict(action="refund",connection="tbank",external_id=parent_payment),author)
        worker_pass(2)
        assert call("subscription",buyer)["state"]=="refunded"
        assert call("subscription",buyer)["reconciling"]==already_sent
        output("docker","start",status["project"]+"-worker-1")
        if already_sent:
            confirm_late(interrupted)
            wait(lambda:not call("subscription",buyer)["reconciling"])
            assert sql("SELECT count(*) FROM access_purchase_rights r JOIN commerce_attempts a ON a.order_id=r.purchase_id WHERE a.id=:'a' AND r.kind='club' AND r.revoked_at IS NULL",a=interrupted)=="1"
        assert sum(e["action"]=="charge" for e in log(interrupted))==int(already_sent)
    checks["parent_refund_before_and_after_charge"]=True

    buyer,racing,_,_=parent(41040)
    output("docker","stop","--time","1",status["project"]+"-worker-1")
    due(racing)
    isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL)")
    raced=child(racing)
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=raced)
    output(*exec_api,"touch","/tmp/stale-"+raced)
    sql("UPDATE commerce_club_renewals SET prepare_after=now()+interval '1 hour' WHERE attempt_id=:'a'",a=raced)
    def delayed_lookup():
        output(*exec_api,"node","--input-type=module","-e","const {processPurchases}=await import('./dist/apps/server/purchases.js');await processPurchases()")
    with ThreadPoolExecutor(1) as pool:
        lookup=pool.submit(delayed_lookup)
        wait(lambda: output(*exec_api,"sh","-c",'test -f "$1" && echo started || true',"_","/tmp/lookup-"+raced))
        try:
            sql("UPDATE commerce_club_renewals SET prepare_after='epoch' WHERE attempt_id=:'a'",a=raced)
            worker_pass(2)
            assert not any(e["action"] in ("init","charge") for e in log(raced))
        finally:
            output(*exec_api,"touch","/tmp/finish-lookup-"+raced)
        lookup.result()
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=raced)=="1"
    worker_pass(2)
    assert not charged(raced)
    output("docker","start",status["project"]+"-worker-1")
    checks["observed_sibling_blocks_concurrent_dispatch"]=True

    # Keep the primary form open when a separately verified sibling is refunded.
    for amount,order,events in [(41041,"first",[]),(41042,"last",["REFUNDED","CONFIRMED"]),(41043,"first",["CONFIRMED","REFUNDED"])]:
        buyer,original,_,_=parent(amount)
        output("docker","stop","--time","1",status["project"]+"-worker-1")
        due(original)
        isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
        a=child(original)
        ref=sql("SELECT external_id FROM commerce_attempts WHERE id=:'a'",a=a)
        assert ref and not charged(a)
        def sibling(state):
            output(*exec_api,"sh","-c",'echo "$2" > "$1"',"_","/tmp/sibling-"+a,state+" "+order)
        def poll():
            sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=a)
            delayed_lookup()
        sibling("REFUNDED")
        sql("UPDATE commerce_club_consents SET next_due=now()+interval '1 day' WHERE parent_attempt=:'p'",p=original)
        # Register the synthetic sibling with the provider. Gate dispatch until
        # the ordinary active queue has read both GetState responses.
        sql("UPDATE commerce_attempts SET recheck_order=true WHERE id=:'a'",a=a)
        poll()
        assert sql("SELECT status='pending' AND external_id=:'ref' AND NOT recheck_order FROM commerce_attempts WHERE id=:'a'",a=a,ref=ref)=="t"
        assert sql("SELECT count(*) FROM commerce_refunds WHERE attempt_id=:'a' AND external_id=:'b' AND status='confirmed'",a=a,b="other-"+a)=="1"
        sql("UPDATE commerce_club_consents s SET next_due=r.due FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt AND r.attempt_id=:'a'",a=a)
        for event in events:
            notify(a,"other-"+a,amount,event)
        worker_pass(2)
        assert sum(e["action"]=="charge" for e in log(a))==int(not events)
        if events:
            assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a' AND external_id=:'b'",a=a,b="other-"+a)=="1"
            assert sql("SELECT count(*) FROM access_purchase_rights r JOIN commerce_attempts a ON a.order_id=r.purchase_id WHERE a.id=:'a' AND kind='club'",a=a)=="1"
        call("subscription/cancel",buyer,dict(id=original))
        output("docker","start",status["project"]+"-worker-1")
    checks["sibling_refund_and_late_signed_confirmation"]=True

    buyer,original,_,_=parent(41044)
    output("docker","stop","--time","1",status["project"]+"-worker-1")
    due(original)
    isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
    a=child(original)
    ref=sql("SELECT external_id FROM commerce_attempts WHERE id=:'a'",a=a)
    call("subscription/cancel",buyer,dict(id=original))
    sibling("CONFIRMED")
    output(*exec_api,"touch","/tmp/barrier-"+a)
    with ThreadPoolExecutor(1) as pool:
        lookup=pool.submit(poll)
        wait(lambda: output(*exec_api,"sh","-c",'test -f "$1" && echo started || true',"_","/tmp/lookup-"+a))
        try:
            # Simulate a previously started local transaction committing while
            # the provider read is outstanding. Webhook locking is tested below.
            sql("UPDATE commerce_attempts SET status='authorized' WHERE id=:'a'",a=a)
        finally:
            output(*exec_api,"touch","/tmp/finish-lookup-"+a)
        lookup.result()
    sibling("REFUNDED")
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a' AND external_id=:'b'",a=a,b="other-"+a)=="1"
    poll()
    assert sql("SELECT count(*) FROM commerce_refunds WHERE attempt_id=:'a' AND external_id=:'b' AND status='confirmed'",a=a,b="other-"+a)=="1"
    assert not charged(a)
    output("docker","start",status["project"]+"-worker-1")
    checks["stale_confirmation_survives_refund"]=True

    for amount,timeout in [(41045,False),(41046,True)]:
        buyer,original,_,_=parent(amount)
        output("docker","stop","--time","1",status["project"]+"-worker-1")
        due(original)
        isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
        a=child(original)
        sibling("CONFIRMED")
        output(*exec_api,"touch","/tmp/barrier-"+a)
        if timeout: output(*exec_api,"touch","/tmp/timeout-"+a)
        with ThreadPoolExecutor(1) as pool:
            webhook=pool.submit(notify,a,"other-"+a,amount,"CONFIRMED")
            wait(lambda: output(*exec_api,"sh","-c",'test -f "$1" && echo started || true',"_","/tmp/lookup-"+a))
            try:
                worker_pass(2)
                assert not charged(a)
                assert sql("SELECT recheck_order AND :'ref'=ANY(discovered) FROM commerce_attempts WHERE id=:'a'",ref="other-"+a,a=a)=="t"
            finally:
                output(*exec_api,"touch","/tmp/finish-lookup-"+a)
            if timeout:
                try: webhook.result()
                except HTTPError: pass
                else: raise AssertionError("unverified payment accepted")
            else: webhook.result()
        if timeout:
            worker_pass(2)
            assert not charged(a)
            assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=a)=="0"
            output(*exec_api,"rm","/tmp/timeout-"+a)
            poll()
        assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a' AND external_id=:'b'",a=a,b="other-"+a)=="1"
        assert not charged(a)
        call("subscription/cancel",buyer,dict(id=original))
        output("docker","start",status["project"]+"-worker-1")
    checks["signed_sibling_fences_dispatch_even_after_timeout"]=True

    output("docker","stop","--time","1",status["project"]+"-worker-1")
    for amount in (41047,41048):
        _,buyer=account()
        offer=tariff(amount,1)
        o=checkout(buyer,offer)
        terms=call("offers/"+offer,buyer)["offers"][0]
        body=agree(buyer,dict(order=o,connection="tbank",consent=dict(mode="monthly-card",amount=amount,nextDate=terms["nextDate"])))
        expect(503 if amount==41047 else 200,"commerce/attempts",body,buyer)
        a=sql("SELECT id FROM commerce_attempts WHERE order_id=:'o'",o=o)
        poll()
        expected="paid" if amount==41047 else "refunded"
        assert sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=a)==expected
        if amount==41047: call("subscription/cancel",buyer,dict(id=a))
        else: assert call("subscription",buyer)["state"]=="refunded"
        parent(amount+11,buyer,settle=False)
    # A settled one-time attempt stays eligible for history after a primary refusal.
    _,buyer=account()
    o=checkout(buyer,tariff(41049,6))
    a,ref=call("attempts",buyer,agree(buyer,dict(order=o,connection="tbank")))["url"].split("/")[-2:]
    sibling("CONFIRMED")
    output(*exec_api,"touch","/tmp/reject-"+a)
    poll()
    assert sql("SELECT status FROM commerce_attempts WHERE id=:'a'",a=a)=="paid"
    output(*exec_api,"touch","/tmp/third-"+a)
    poll()
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=a)=="2"
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='club'",o=o)=="1"
    output("docker","start",status["project"]+"-worker-1")
    checks["final_parent_and_late_one_time_history"]=True

    output("docker","stop","--time","1",status["project"]+"-worker-1")
    buyer,a,ref,_=parent(41051,settle=False)
    sibling("AUTHORIZED")
    output(*exec_api,"touch","/tmp/reject-"+a)
    notify(a,ref,41051,"REJECTED")
    replacement=tariff(41052,1)
    replacement_order=checkout(buyer,replacement)
    date=call("offers/"+replacement,buyer)["offers"][0]["nextDate"]
    replacement_body=agree(buyer,dict(order=replacement_order,connection="tbank",consent=dict(mode="monthly-card",amount=41052,nextDate=date)))
    expect(409,"commerce/attempts",replacement_body,buyer)
    poll()
    expect(409,"commerce/attempts",replacement_body,buyer)
    sibling("REJECTED")
    poll()
    assert call("subscription",buyer)["state"]=="declined"
    expect(200,"commerce/attempts",agree(buyer,replacement_body),buyer)
    _,buyer=account()
    o=checkout(buyer,tariff(41053,6))
    expect(503,"commerce/attempts",agree(buyer,dict(order=o,connection="test")),buyer)
    a=sql("SELECT id FROM commerce_attempts WHERE order_id=:'o'",o=o)
    raw=json.dumps(dict(id=a,reference="lost-"+a,amount=41053,currency="RUB",state="failed")).encode()
    signature=hmac.new(profile["TEST_BANK_SECRET"].encode(),raw,"sha256").hexdigest()
    with urlopen(Request(web+"/integrations/payments/test",data=raw,headers={"X-Payment-Signature":signature,"Content-Type":"application/json"})) as response: assert response.read()==b"OK"
    poll()
    assert sql("SELECT status='failed' AND NOT recheck_order AND NOT EXISTS(SELECT FROM commerce_payments WHERE attempt_id=a.id) FROM commerce_attempts a WHERE id=:'a'",a=a)=="t"
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o'",o=o)=="0"
    expect(200,"commerce/attempts",agree(buyer,dict(order=o,connection="tbank")),buyer)
    output("docker","start",status["project"]+"-worker-1")
    checks["definitive_failure_per_provider"]=True

    # A refund can be the first terminal observation of the dispatched renewal.
    buyer,original,_,_=parent(41030)
    due(original)
    sent=wait(lambda:child(original))
    wait(lambda:charged(sent))
    wait(lambda:call("subscription",buyer)["state"]=="refunded")
    assert not call("subscription",buyer)["reconciling"]
    parent(41031,buyer)
    checks["refund_first"]=True

    # A second success grants one period; the original Charge is still open.
    buyer,original,_,_=parent(41032)
    due(original)
    sent=wait(lambda:child(original))
    wait(lambda:charged(sent))
    sql("UPDATE commerce_attempts SET checked_at='-infinity' WHERE id=:'a'",a=sent)
    wait(lambda:sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=sent)=="1")
    call("subscription/cancel",buyer,dict(id=original))
    assert call("subscription",buyer)["reconciling"]
    offer=tariff(41033,1)
    order=checkout(buyer,offer)
    quote=call("offers/"+offer,buyer)["offers"][0]
    replacement=agree(buyer,dict(order=order,connection="tbank",consent=dict(mode="monthly-card",amount=41033,nextDate=quote["nextDate"])))
    expect(409,"commerce/attempts",replacement,buyer)
    confirm_late_marker="/tmp/resolve-"+sent
    output(*exec_api,"touch",confirm_late_marker)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=sent)
    wait(lambda:not call("subscription",buyer)["reconciling"])
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'",a=sent)=="2"
    assert call("attempts",buyer,agree(buyer,replacement))["url"]
    checks["sibling_success_original_unknown"]=True

    buyer,parent_id,_,_=parent(41012)
    output("docker","stop","--time","1",status["project"]+"-worker-1")
    due(parent_id)
    isolated("await r.reserveRenewal(process.env.TBANK_TERMINAL);await r.prepareRenewal(process.env.TBANK_TERMINAL)")
    interrupted=child(parent_id)
    try:
        isolated("await r.dispatchCharge(process.env.TBANK_TERMINAL,()=>process.exit(91))")
    except subprocess.CalledProcessError as error:
        assert error.returncode==91
    else:
        raise AssertionError("dispatch did not reach the send boundary")
    assert call("subscription",buyer)["reconciling"]
    output("docker","start",status["project"]+"-worker-1")
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=interrupted)
    wait(lambda:any(e.get("status")=="NEW" for e in log(interrupted)))
    worker_pass(2)
    assert not charged(interrupted) and call("subscription",buyer)["reconciling"]
    output(*exec_api,"touch","/tmp/expire-"+interrupted)
    sql("UPDATE commerce_attempts SET checked_at='epoch' WHERE id=:'a'",a=interrupted)
    wait(lambda:call("subscription",buyer)["state"]=="declined")
    assert not call("subscription",buyer)["reconciling"] and not charged(interrupted)
    parent(41013,buyer)
    checks["crash_at_charge_marker_manual_return"]=True
finally:
    output("docker","start",status["project"]+"-worker-1")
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
