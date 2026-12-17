"""Синтетические выдачи на лёгком стенде без фоновых списаний."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from uuid import uuid4
import json
import os

from club_terms_fixture import configure_club, agree
from cabinet_fixture import account, expect, output, revision, sql, status

assert os.getenv("TEST_LIGHT_STAND") == "1"
container = status["project"] + "-api-1"
owner_email, owner = account()
prefix = f"manual-{uuid4().hex}-"
email, reader = account(prefix + "1@example.test")
other, _ = account(prefix + "2@example.test")
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]

def support(command, code=200):
    return expect(code, "support", command, owner)[1]

def apply(command, preview):
    return dict(command, action="applyGrant", token=preview["token"], idempotencyKey=str(uuid4()))

def iso(date):
    return date.isoformat(timespec="milliseconds").replace("+00:00", "Z")

def offer(part):
    return expect(200, "commerce/offers", dict(title="Графика", amount=100, parts=[part]), owner)[1]["id"]

output(*role, "grant", data=owner_email)
try:
    configure_club(owner)
    course = expect(200, "courses", dict(action="create", title="Графика"), owner)[1]["id"]
    lesson = expect(200, "courses", dict(action="addLesson",courseId=course,version=1,title="Перспектива",text="Линии",publish=True),owner)[1]["materialId"]
    expect(200, "courses", dict(action="publishProgramme",courseId=course,version=2),owner)
    product = offer(dict(kind="course", id=course, title="Графика", days=10))
    account_id = support(dict(action="students", query=email))["students"][0]["accountId"]
    def card():
        return support(dict(action="student", accountId=account_id))
    def has_course():
        return any(r["target"] == course and r["active"] for b in card()["bases"] for r in b["rights"])

    command = dict(action="previewGrant", offer=product, recipients=dict(list=[email, other]),
                   startsAt="2026-03-10T00:00:00.000Z", days=None, reason="Приз")
    duplicate = offer(dict(kind="course", id=course, title="Эскизы", days=5))
    versions = {row["id"]: row for row in card()["offers"] if row["id"] in (product,duplicate)}
    assert versions[product]["title"] == versions[duplicate]["title"]
    for version,part_name in ((product,"Графика"), (duplicate,"Эскизы")):
        inspection = support(dict(command,offer=version))
        assert inspection["offer"] == version
        assert inspection["summary"] == versions[version]["summary"]
        assert part_name in inspection["summary"]
    preview = support(command)
    assert sorted(r["email"] for r in preview["rows"]) == [email, other]
    assert preview["reason"] == "Приз" and not card()["bases"]
    filtered = dict(query=prefix, contact="email")
    for recipients in (filtered, dict(file=f"\ufeff{other}\r\n{email}\n")):
        assert support(dict(command, recipients=recipients))["rows"] == preview["rows"]
    bad = dict(command, recipients=dict(list=[email, account_id, "missing"]))
    conflicts = support(bad)
    assert len(conflicts["conflicts"]) == 2
    support(apply(bad, conflicts), 409)
    issue = apply(command, preview)
    for operation in (command, issue):
        expect(401, "support", operation)
        expect(403, "support", operation, reader)
    with ThreadPoolExecutor(2) as pool:
        a, b = pool.map(support, [issue, issue])
    assert a == b and len(a["issued"]) == 2 and has_course()
    expect(200,"lessons/"+lesson,session=reader)
    assert any(item["id"] == lesson and item["title"] == "Перспектива" and item["sources"] for item in card()["materials"])
    support(dict(issue, reason="Подмена"), 409)
    support(dict(issue, idempotencyKey=str(uuid4())), 409)
    assert sql("SELECT count(*) FROM commerce_manual_bases WHERE offer_id=:'id'", id=product) == "2"
    assert sql("SELECT count(*) FROM commerce_orders WHERE offer_id=:'id'", id=product) == "0"
    future = dict(command, startsAt="2099-01-01T00:00:00.000Z", days=15, recipients=dict(list=[email]))
    planned = support(future)
    assert planned["rows"][0]["expires"] == "2099-01-16T00:00:00.000Z"
    scheduled = support(apply(future, planned))["issued"][0]["basis"]
    basis = next(row["basis"] for row in a["issued"] if row["accountId"] == account_id)
    support(dict(action="revoke", accountId=account_id, basis=basis))
    assert not has_course()
    expect(403,"lessons/"+lesson,session=reader)
    early = dict(future, basis=scheduled, startsAt=command["startsAt"], days=7)
    denied = support(early)
    assert denied["conflicts"], "Будущая выдача не подлежит продлению"
    support(apply(early, denied), 409)
    assert sql("SELECT expires_at='2099-01-16 00:00:00+00' FROM access_purchase_rights WHERE purchase_id=:'id'", id=scheduled) == "t"
    row = support(future)["rows"][0]
    assert row["previous"] == [] and row["scheduled"] == [dict(startsAt=future["startsAt"], expires="2099-01-16T00:00:00.000Z")]
    assert not any(item["id"] == lesson for item in card()["materials"])
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'a',:'c')", a=account_id,c=course)
    assert support(future)["rows"][0]["previous"] == [None]
    expect(200,"lessons/"+lesson,session=reader)
    support(apply(command, support(command)))

    club = "00000000-0000-4000-8000-000000000040"
    tariff = offer(dict(kind="club", id=club, title="Клуб", days=None, months=1))
    due = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    order, parent = str(uuid4()), str(uuid4())
    sql("""
      INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
      SELECT :'o',:'a',:'email',id,title,amount,currency,parts FROM commerce_offers WHERE id=:'id';
      INSERT INTO commerce_attempts(id,order_id,connection,method,external_id,status,terminal)
      VALUES(:'p',:'o','tbank','card-parent',:'p','paid','sandbox');
      INSERT INTO commerce_payments(connection,external_id,attempt_id,amount) VALUES('tbank',:'p',:'p',100);
      INSERT INTO commerce_purchases(order_id,issued) VALUES(:'o',true);
      INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(:'o',:'a','club',:'club',:'due');
      INSERT INTO access_club_periods(purchase_id,account_id,paid_at,months) VALUES(:'o',:'a',:'due'::timestamptz-interval '1 month',1);
      INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,next_due,parent_payment,rebill_id)
      VALUES(:'p',:'a','sandbox',100,:'due'::timestamptz::date,'active',:'due',:'p','synthetic');
      INSERT INTO learning_lessons(account_id,material,completed) VALUES(:'a',gen_random_uuid(),true);
    """, o=order, a=account_id, p=parent, id=tariff, email=email, club=club, due=iso(due))
    assert sql("SELECT count(*) FROM commerce_due_renewals WHERE parent_attempt=:'p'", p=parent) == "1"
    gift = dict(command, offer=tariff, days=40, startsAt=iso(due-timedelta(days=1)), recipients=dict(list=[email]))
    support(dict(action="grant",accountId=account_id,offer=tariff,idempotencyKey=str(uuid4())),409)
    assert sql("SELECT next_due=:'d' FROM commerce_club_consents WHERE parent_attempt=:'p'", p=parent,d=iso(due)) == "t"
    proposed = support(gift)
    shifted = iso(due+timedelta(days=40))
    assert proposed["rows"][0]["nextDue"] == shifted
    confirm = apply(gift, proposed)
    assert support(confirm) == support(confirm)
    assert sql("SELECT next_due=:'d' FROM commerce_club_consents WHERE parent_attempt=:'p'", p=parent, d=shifted) == "t"
    output("docker", "exec", "-i", container, "node", "--input-type=module", "-", data="""
      process.env.TBANK_TERMINAL='sandbox';
      process.env.TBANK_PASSWORD='synthetic';
      let calls=0;
      globalThis.fetch=async()=>{calls++; throw Error('External call')};
      const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');
      await processRenewal();
      if(calls) throw Error('Charge attempted');
    """)
    assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent) == "0"
    assert support(dict(gift, days=None))["conflicts"]
    gift_basis = support(confirm)["issued"][0]["basis"]
    extend = dict(gift, basis=gift_basis, days=2, reason="Ещё два дня")
    extra = apply(extend, support(extend))
    assert support(extra) == support(extra)
    record = card()
    assert record["subscriptions"][0]["nextDue"] == iso(due+timedelta(days=42))
    assert record["payments"][0]["amount"] == 100 and record["progress"][0]["completed"]
    assert record["changes"][0]["reason"] == "Ещё два дня"
    support(dict(action="revoke", accountId=account_id, basis=gift_basis))
    assert card()["changes"][0]["kind"] == "manual_revoke" and has_course()
    assert sql("SELECT next_due=:'d' FROM commerce_club_consents WHERE parent_attempt=:'p'", p=parent, d=iso(due)) == "t"
    lifetime = dict(gift, days=None, recipients=dict(list=[other]))
    member = support(apply(lifetime, support(lifetime)))["issued"][0]["accountId"]
    assert sql("SELECT count(*) FROM commerce_club_consents WHERE account_id=:'a'", a=member) == "0"
    # An unrelated buyer purchases one month now, before the scheduled gift.
    later_email, later_buyer = account()
    future_club = dict(future, offer=tariff, recipients=dict(list=[later_email]))
    planned_club = support(apply(future_club, support(future_club)))["issued"][0]
    purchase = str(uuid4())
    output("docker", "exec", "-i", container, "node", "--input-type=module", "-", planned_club["accountId"], purchase, club, data="""
      import {Client} from 'pg';
      import {grantPurchase} from './dist/apps/server/modules/access/index.js';
      const [account,id,club]=process.argv.slice(2);
      const db=new Client();
      await db.connect();
      await grantPurchase(id,account,new Date().toISOString(),[{kind:"club",id:club,days:null,months:1,title:"Клуб"}],db);
      await db.end();
    """)
    assert sql("SELECT expires_at=paid_at+interval '1 month' FROM access_purchase_rights JOIN access_club_periods USING(purchase_id) WHERE purchase_id=:'o' AND kind='club'",o=purchase)=="t"
    assert sql("SELECT expires_at='2099-01-16 00:00:00+00' FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='club'",o=planned_club["basis"])=="t"
    assert expect(200,"courses/club",session=later_buyer)[1]["expires"][:4] != "2099"
    historical, key = str(uuid4()), str(uuid4())
    sql("""
      INSERT INTO commerce_manual_bases(id,request_key,account_id,offer_id,title)
      SELECT :'b',:'k',:'a',id,title FROM commerce_offers WHERE id=:'offer';
      INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id)
      VALUES (:'b',:'a','course',:'course');
    """, b=historical,k=key,a=account_id,offer=product,course=course)
    replay = dict(action="grant",accountId=account_id,offer=product,idempotencyKey=key)
    def rights():
        return sql("SELECT jsonb_agg(to_jsonb(r) ORDER BY purchase_id) FROM access_purchase_rights r WHERE account_id=:'a'", a=account_id)
    before = rights(), card()["changes"]
    assert support(replay) == support(replay) == dict(basis=historical)
    assert before == (rights(), card()["changes"])

    # A contiguous future gift must already be included in the consent and actual billing date.
    from support_bank_fixture import setup, notify
    setup()
    address, buyer = account()
    tomorrow = iso(datetime.now(timezone.utc) + timedelta(days=1))
    upcoming = dict(gift, recipients=dict(list=[address]), startsAt=tomorrow, days=7)
    support(apply(upcoming, support(upcoming)))
    expect(200, "courses/club", dict(action="include",kind="course",id=course), owner)
    expect(403, "lessons/"+lesson, session=buyer)
    paid = str(uuid4())
    expect(200, "commerce/orders", dict(id=paid,offer=tariff), buyer)
    quote = expect(200, "commerce/offers/"+tariff, session=buyer)[1]["offers"][0]
    consent = dict(mode="monthly-card",amount=100,nextDate=quote["nextDate"])
    attempt, ref = expect(200,"commerce/attempts",agree(buyer,dict(order=paid,connection="tbank",consent=consent)),buyer)[1]["url"].split("/")[-2:]
    payment = dict(connection="tbank",amount=100,attempt=attempt,reference=ref)
    assert notify(payment,"CONFIRMED") == (200,"OK")
    assert notify(payment,"AUTHORIZED",RebillId=ref) == (200,"OK")
    assert expect(200,"commerce/subscription",session=buyer)[1]["state"] == "active"
    delayed = sql("""
      SELECT s.next_due=p.paid_at+interval '1 month'+interval '7 days'
        AND s.agreed_date=(s.next_due AT TIME ZONE 'UTC')::date AND s.agreed_date=:'date'
      FROM commerce_club_consents s CROSS JOIN access_club_periods p
      WHERE s.parent_attempt=:'a' AND p.purchase_id=:'o'
    """, a=attempt, o=paid, date=quote["nextDate"])
    expect(200, "lessons/"+lesson, session=buyer)
    access = support(dict(command,recipients=dict(list=[address])))["rows"][0]
    expiry = expect(200, "courses/club", session=buyer)[1]["expires"]
    assert delayed == "t" and access["previous"] == [expiry] and access["viaClub"], (delayed,access,expiry)
    uppercase = offer(dict(kind="course", id=course.upper(), title="Графика", days=10))
    same_course = support(dict(command, offer=uppercase, recipients=dict(list=[address])))["rows"][0]
    assert same_course == access, (same_course, access)
    # A scheduled lifetime grant cannot be combined with a recurring agreement in either order.
    future_address, future_buyer = account()
    opened = str(uuid4())
    expect(200, "commerce/orders", dict(id=opened,offer=tariff), future_buyer)
    old_date = expect(200, "commerce/offers/"+tariff, session=future_buyer)[1]["offers"][0]["nextDate"]
    tomorrow = iso(datetime.now(timezone.utc)+timedelta(days=1))
    scheduled_lifetime = dict(gift, recipients=dict(list=[future_address]), days=None, startsAt=tomorrow)
    upcoming_member = support(apply(scheduled_lifetime, support(scheduled_lifetime)))["issued"][0]
    assert not expect(200,"courses/club",session=future_buyer)[1]["expires"]
    old_consent = dict(mode="monthly-card",amount=100,nextDate=old_date)
    old_attempt = dict(order=opened,connection="tbank",consent=old_consent)
    expect(409,"commerce/attempts",agree(future_buyer,old_attempt),future_buyer)
    for result in (expect(200,"commerce/orders",session=future_buyer)[1][0],
                   expect(200,"commerce/offers/"+tariff,session=future_buyer)[1]["offers"][0]):
        assert result["methods"] == [] and "nextDate" not in result
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=opened) == "0"
    assert sql("SELECT count(*) FROM commerce_club_consents WHERE account_id=:'a'",a=upcoming_member["accountId"]) == "0"
    support(dict(action="revoke",accountId=upcoming_member["accountId"],basis=upcoming_member["basis"]))
    assert expect(200,"commerce/offers/"+tariff,session=future_buyer)[1]["offers"][0]["nextDate"] == old_date
    opposite = dict(scheduled_lifetime, recipients=dict(list=[address]))
    denied = support(opposite)
    holder = denied["rows"][0]["accountId"]
    assert "Сначала отключи автопродление · " + holder in denied["conflicts"]
    support(apply(opposite, denied), 409)
    # Cancellation stops further renewals. It cannot settle an already sent charge.
    sql("UPDATE commerce_club_consents SET next_due=now()-interval '1 second' WHERE parent_attempt=:'a'", a=attempt)
    output("docker","exec","-i",container,"node","--input-type=module","-",attempt,data="""
      const {reserveRenewal,dispatchCharge} = await import('./dist/apps/server/modules/commerce/adapters/renewals.js');
      const {db}=await import('./dist/apps/server/modules/commerce/adapters/database.js');
      await reserveRenewal("synthetic36");
      const prepared=await db.query("UPDATE commerce_attempts a SET status='pending',external_id=a.id::text FROM commerce_club_renewals r WHERE r.parent_attempt=$1 AND a.id=r.attempt_id RETURNING a.id",[process.argv[2]]);
      let sent=[];
      await dispatchCharge("synthetic36",async ref=>sent.push(ref));
      if(sent.length!==1 || sent[0]!==prepared.rows[0].id) throw Error('Expected one synthetic charge');
    """)
    expect(200,"commerce/subscription/cancel",dict(id=attempt),buyer)
    current = dict(opposite,startsAt=iso(datetime.now(timezone.utc)-timedelta(minutes=1)))
    held = support(current)
    assert held["conflicts"] == ["Платёж на сверке · " + holder], held["conflicts"]
    support(apply(current, held), 409)
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE account_id=:'a' AND kind='club' AND expires_at IS NULL",a=holder)=="0"
    output("docker","exec","-i",container,"node","--input-type=module","-",attempt,data="""
      const {db,recordReconciliation}=await import('./dist/apps/server/modules/commerce/adapters/database.js');
      const {rows:[child]}=await db.query("SELECT a.* FROM commerce_attempts a JOIN commerce_club_renewals r ON a.id=r.attempt_id WHERE r.parent_attempt=$1 AND r.stage='charging'",[process.argv[2]]);
      await recordReconciliation(child,[{id:child.id,external:child.external_id,amount:100,status:'failed'}],false);
    """)
    settled = support(current)
    assert not settled["conflicts"]
    assert len(support(apply(current, settled))["issued"]) == 1
    # A legacy pending charge may predate the lifetime check.
    output("docker","exec","-i",container,"node","--input-type=module","-",data="""
      const {reserveRenewal} = await import('./dist/apps/server/modules/commerce/adapters/renewals.js');
      await reserveRenewal("sandbox");
    """)
    sql("""
      INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
      VALUES(gen_random_uuid(),:'a','club',:'club',NULL);
    """,a=account_id,club=club)
    output("docker","exec","-i",container,"node","--input-type=module","-",data="""
      const {dispatchCharge} = await import('./dist/apps/server/modules/commerce/adapters/renewals.js');
      const {Client}=await import('pg');
      const db=new Client();
      await db.connect();
      const prepared=await db.query("UPDATE commerce_attempts SET status='pending',external_id=id::text WHERE terminal='sandbox' AND method='card-renewal'");
      if(prepared.rowCount!==1) throw Error('Expected one previously prepared renewal');
      let calls=0;
      await dispatchCharge("sandbox",async()=>{calls++});
      await db.end();
      if(calls) throw Error('Lifetime member charged');
    """)
    assert sql("SELECT state FROM commerce_club_consents WHERE parent_attempt=:'p'",p=parent) == "cancelled"
    print(json.dumps(dict(revision=revision, recipients=2, nextDue=shifted, storage="PostgreSQL", oldDueBankCalls=0, giftRenewal=quote["nextDate"], viaClub=access["viaClub"], historicalReplay=True)))
finally:
    output(*role, "revoke", data=owner_email)
