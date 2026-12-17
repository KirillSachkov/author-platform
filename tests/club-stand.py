"""Exercise club purchases, live selection and independent rights through public operations."""
from bank_server import start_bank
from datetime import timezone, datetime
import hmac
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4
from club_terms_fixture import configure_club
from cabinet_fixture import accepted_purchase, publish_test_offer, account, db, expect, output, revision, sql, status, web
from community_purchase import wait

profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TEST_BANK_URL"] == "http://api:9866/test"
container=status["project"]+"-api-1"
start_bank(container)
email,author=account()
role=["docker","exec","-i",container,"node","dist/apps/server/author.js"]
output(*role,"grant",data=email)
_,early=account()
_,later=account()
_,dual=account()
_,new_member=account()
club_id="00000000-0000-4000-8000-000000000040"
group_id="00000000-0000-4000-8000-000000000039"

def call(path,session,body=None): return expect(200,path,body,session)[1]
def course(action,**kw):return call("courses",author,dict(action=action,**kw))
def new_course(title):
    cid=course("create",title=title)["id"]
    mid=course("addLesson",courseId=cid,version=1,title=title+" · урок",text="Пример композиции",publish=True)["materialId"]
    course("publishProgramme",courseId=cid,version=2)
    return cid,mid
def select(action,kind,id):return call("courses/club",author,dict(action=action,kind=kind,id=id))
def publish(title,parts):return publish_test_offer(dict(title=title,amount=40000,parts=parts),author)["id"]
def pay(offer,buyer):
    order=str(uuid4())
    call("commerce/orders",buyer,dict(id=order,offer=offer))
    url=call("commerce/attempts",buyer,dict(order=order,connection="test",**accepted_purchase(order,buyer)))["url"]
    attempt,ref=url.split("/")[-2:]
    raw=json.dumps(dict(id=attempt,reference=ref,amount=40000,currency="RUB",state="paid")).encode()
    signature=hmac.new(profile["TEST_BANK_SECRET"].encode(),raw,"sha256").hexdigest()
    for _ in range(2):
        with urlopen(Request(web+"/integrations/payments/test",data=raw,headers={"X-Payment-Signature":signature,"Content-Type":"application/json"})) as r:assert r.read()==b"OK"
    wait(lambda:any(o["id"]==order and o["issued"] and o["payments"]==1 for o in call("commerce/orders",buyer)))
    return order
def page(path,session):
    with urlopen(Request(web+path,headers={"Cookie":session})) as r:return r.geturl(),r.read().decode()
def items(buyer):return {i["id"]:i["state"] for i in call("courses/club",buyer)["items"]}
def has_group(buyer):
    return any(row["id"]==group_id for row in call("community/target-"+group_id,buyer)["rows"])
def expire(order):
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'o'",o=order)

def check_renewal_dates(buyer, purchase, monthly):
    # The paid term rolls into January in Moscow. Consent names the UTC charge date.
    order=str(uuid4())
    call("commerce/orders",buyer,dict(id=order,offer=monthly))
    def current_year():
        return int(sql("SELECT extract(year FROM now() AT TIME ZONE 'Europe/Moscow')"))
    def set_expiry(instant):
        sql("UPDATE access_purchase_rights SET expires_at=:'expiry' WHERE purchase_id=:'o' AND kind='club'",expiry=instant,o=purchase)

    year=current_year()+2
    for clock,until,renewed in [
        ("20:59:59",f"31 декабря {year}",f"31 января {year+1}"),
        ("21:00:00",f"1 января {year+1}",f"1 февраля {year+1}"),
    ]:
        expiry=f"{year}-12-31T{clock}.000Z"
        set_expiry(expiry)
        assert call("courses/club",buyer)["expires"]==expiry
        quote=next(o for o in call("commerce/orders",buyer) if o["id"]==order)
        assert quote["clubExpiry"]==f"{year+1}-01-31T{clock}.000Z"
        assert quote["nextDate"]==f"{year+1}-01-31"
        html=page("/orders/"+order,buyer)[1]
        assert f"клуб будет доступен до {renewed} (мск)." in html
        assert f"31 января {year+1} (UTC)" in html and f'data-date="{year+1}-01-31"' in html
        assert f">До {until}</span>" in page("/club",buyer)[1],until

    # Only the current Moscow year may be omitted. Retry if the request crossed New Year.
    while True:
        year=current_year()
        set_expiry(f"{year}-12-31T21:00:00.000Z")
        club=page("/club",buyer)[1]
        if year==current_year():
            assert f">До 1 января {year+1}</span>" in club
            break

def check_historical_starts(previous_043):
    # Replay the upgrade with the event shapes and paid periods available in #40.
    scratch="club_upgrade_"+uuid4().hex
    psql=["docker","exec","-i",db,"psql","-XAtq","-v","ON_ERROR_STOP=1","-U","platform"]
    course_id=str(uuid4())
    def query(text,*variables):
        return output(*psql,"-d",scratch,"-v","course="+course_id,"-v","club="+club_id,*variables,data=text)
    root=Path("apps/server/modules")
    applied=set()
    def upgrade(include):
        pending=[p for p in sorted(root.glob("*/migrations/*.sql")) if p not in applied and include(p)]
        query("".join("BEGIN;\n"+p.read_text()+"\nINSERT INTO platform_migrations VALUES ('"+
            str(p.relative_to(root))+"'); COMMIT;\n" for p in pending))
        applied.update(pending)
    output(*psql,"-c","CREATE DATABASE "+scratch)
    try:
        query("CREATE TABLE platform_migrations(name text PRIMARY KEY)")
        # Replay the schema before #40, including its already released commerce,
        # community and identity migrations. Later cross-module dependencies
        # must enter together in the final upgrade.
        main_limit={"commerce":45,"community":46,"identity":42}
        def accepted(p):
            return int(p.name[:3])<main_limit.get(p.parents[1].name,40)
        upgrade(accepted)
        upgrade(lambda p:p.name in ("040-club.sql","040-course-start.sql"))
        query("""
            INSERT INTO access_club_selection VALUES ('course',:'course','2026-03-01');
            INSERT INTO access_club_periods
            SELECT gen_random_uuid(),subject,joined::timestamptz,6 FROM (VALUES
              ('direct','2026-01-01'),('programme','2026-01-01'),('new','2026-04-01'),
              ('lapsed','2025-01-01'),('independent','2026-01-01'),('expired','2026-01-01'),
              ('repeat','2026-01-01'),('later-purchase','2026-01-01')) members(subject,joined);
            INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
            SELECT purchase_id,account_id,'club',:'club',paid_at+interval '6 months' FROM access_club_periods;
            SELECT activity.append('lesson.opened',account_id,jsonb_build_object('account',account_id) ||
              CASE WHEN account_id IN ('direct','independent','expired','later-purchase') THEN jsonb_build_object('targets',jsonb_build_array(
                jsonb_build_object('kind','course','id',:'course'::text)))
              ELSE jsonb_build_object('course',:'course'::text) END,'2026-02-01')
            FROM access_club_periods;
        """)
        query("""INSERT INTO access_purchase_rights VALUES
          (gen_random_uuid(),'independent','course',:'course',NULL,NULL),
          (gen_random_uuid(),'expired','course',:'course','2026-01-20',NULL),
          (gen_random_uuid(),'later-purchase','course',:'course',NULL,NULL);
          SELECT activity.append('purchase.confirmed',purchase_id::text,'{}','2026-02-20')
          FROM access_purchase_rights WHERE account_id='later-purchase' AND kind='course'""")
        upgrade(lambda p:p.name in ("042-historical-club-access.sql","042-club-course-start.sql"))
        # The actual 042 reader locked the inferred row without replacing xmin.
        query("""BEGIN; INSERT INTO activity.club_course_start VALUES('repeat',:'course','2026-02-15')
          ON CONFLICT(subject,course) DO UPDATE SET started_at=excluded.started_at
          WHERE excluded.started_at<activity.club_course_start.started_at;
          SELECT activity.append('lesson.opened','repeat-confirmed',
            jsonb_build_object('account','repeat','course',:'course'::text),'2026-02-15'); COMMIT;""")
        repair=Path("apps/server/modules/activity/adapters/recover-club-starts.psql").read_text()
        if previous_043:
            # This is the evidence a retained physical 042 snapshot can supply.
            evidence=query(repair,"-v","extract=true")
            assert len(json.loads(evidence))==1
            upgrade(lambda p:p.parents[1].name in {"access", "activity"} and p.name.startswith("043-"))
        if previous_043:
            upgrade(lambda p:int(p.name[:3])<50)
            # Legacy rows are identical except for the transaction that closed
            # one unsent Init while moving the term for another purchase.
            query("""INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
              SELECT gen_random_uuid(),'migration','upgrade@example.test',gen_random_uuid(),title,100,'RUB',CASE WHEN title='term' THEN jsonb_build_array(jsonb_build_object('kind','club','id',:'club'::text)) ELSE '[]'::jsonb END
              FROM unnest(ARRAY['parent','unsent','ambiguous','term']) title;
              INSERT INTO commerce_attempts(order_id,connection,method,external_id,status)
              SELECT id,'tbank',CASE WHEN title='parent' THEN 'card-parent' ELSE 'card-renewal' END,title,'pending'
              FROM commerce_orders WHERE title<>'term';
              INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
              SELECT id,'migration','original',100,current_date,'active',now() FROM commerce_attempts WHERE external_id='parent';
              INSERT INTO commerce_club_renewals(parent_attempt,due,attempt_id,stage)
              SELECT s.parent_attempt,s.next_due+CASE a.external_id WHEN 'unsent' THEN interval '1 month' ELSE interval '2 months' END,
                a.id,'closed' FROM commerce_club_consents s CROSS JOIN commerce_attempts a WHERE a.method='card-renewal';
              BEGIN;
              INSERT INTO commerce_purchases(order_id) SELECT id FROM commerce_orders WHERE title='term';
              UPDATE commerce_club_renewals SET stage='closed' WHERE attempt_id IN (SELECT id FROM commerce_attempts WHERE external_id='unsent');
              COMMIT;
              UPDATE commerce_purchases SET mail_state='sent' WHERE order_id=(SELECT id FROM commerce_orders WHERE title='term');""")
            upgrade(lambda p:p.name.startswith("050-"))
            assert query("SELECT count(*) FROM commerce_club_renewals WHERE stage='deferred'")=="0"
            upgrade(lambda p:p.name.startswith("051-"))
            query("""UPDATE commerce_attempts SET status='refunded',recheck_order=false WHERE external_id='parent';
              UPDATE commerce_club_consents SET state='pending';
              INSERT INTO commerce_attempts(order_id,connection,method,external_id,status)
              SELECT id,'tbank','card-once','legacy-refusal','failed' FROM commerce_orders WHERE title='term';""")
        upgrade(lambda p:True)
        if previous_043:
            assert query("SELECT count(*) FROM commerce_attempts WHERE external_id IN ('parent','legacy-refusal') AND recheck_order AND checked_at='epoch'")=="2"
            assert query("""SELECT external_id||'='||stage FROM commerce_club_renewals r JOIN commerce_attempts a
              ON a.id=r.attempt_id ORDER BY external_id""").splitlines()==["ambiguous=closed","unsent=deferred"]
        expected=["direct","expired","later-purchase"]
        if previous_043:
            assert query("SELECT activity.course_started_before('repeat',:'course','2026-03-01')")=="f"
            query(repair,"-v","extract=false","-v","evidence="+evidence)
            query(repair,"-v","extract=false","-v","evidence="+evidence)
        expected.append("repeat")
        assert query("""SELECT account_id FROM access_club_periods
            WHERE activity.course_started_before(account_id,:'course','2026-03-01')
            ORDER BY account_id""").splitlines()==expected
    finally:
        output(*psql,"-c","DROP DATABASE "+scratch)

try:
    configure_club(author)
    for previous_043 in [False,True]:
        check_historical_starts(previous_043)
    cid,mid=new_course("Композиция")
    preview=course("addLesson",courseId=cid,version=3,title="Знакомство",text="Пример",publish=True)["materialId"]
    course("publishLessons",lessons=[dict(materialId=preview,version=1,visibility=dict(open=True,expectedGeneration=1))])
    course("publishProgramme",courseId=cid,version=4)
    resource_course,resource=new_course("Палитра")
    sibling=course("addLesson",courseId=resource_course,version=3,title="Другой урок",text="Пример",publish=True)["materialId"]
    course("publishProgramme",courseId=resource_course,version=4)
    select("include","course",cid)
    expect(403,"courses/club",dict(kind="course",id=cid,action="archive"),early)
    single=publish("Композиция и группа",[dict(kind="course",id=cid,title="Композиция",days=None),dict(kind="community",id=group_id,title="Практикум",days=None)])
    def tariff(months):
        return publish(f"Клуб на {months} месяцев",[dict(kind="club",id=club_id,title="Клуб",days=None,months=months)])
    half,year=tariff(6),tariff(12)
    pending_course=str(uuid4())
    call("commerce/orders",early,dict(id=pending_course,offer=single))
    assert "Перейти к оплате" in page("/orders/"+pending_course,early)[1]
    standalone=pay(single,dual)
    early_order=pay(half,early)
    bundle=publish("Два курса",[dict(kind="course",id=c,title="Курс",days=None) for c in (cid,resource_course)])
    assert f'data-offer="{bundle}"' in page("/offers/"+bundle,early)[1]
    bundle_order=str(uuid4())
    call("commerce/orders",early,dict(id=bundle_order,offer=bundle))
    assert call("commerce/attempts",early,dict(order=bundle_order,connection="test",**accepted_purchase(bundle_order,early)))["url"]
    grouped_bundle=publish("Два курса и группа",[dict(kind="course",id=c,title="Курс",days=None) for c in (resource_course,cid)]+[dict(kind="community",id=group_id,title="Группа",days=None)])
    assert page("/offers/"+grouped_bundle,early)[0].endswith("/courses/"+cid+"?published=1")
    expect(409,"commerce/orders",dict(id=str(uuid4()),offer=grouped_bundle),early)
    pending_page=page("/orders/"+pending_course,early)[1]
    assert f'href="/courses/{cid}?published=1"' in pending_page
    assert "Перейти к оплате" not in pending_page and "/communities/"+group_id not in pending_page
    expect(409,"commerce/attempts",dict(order=pending_course,connection="test"),early)
    pending_renewal=str(uuid4())
    call("commerce/orders",early,dict(id=pending_renewal,offer=year))
    expiry=sql("""SELECT to_char((expires_at+interval '12 months') AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY')
        FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='club'""",o=early_order)
    forecast=next(o for o in call("commerce/orders",early) if o["id"]==pending_renewal)["clubExpiry"]
    renewal_page=page("/orders/"+pending_renewal,early)[1]
    day,month,year_=expiry.split(".")
    month=["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"][int(month)-1]
    assert f"клуб будет доступен до {int(day)} {month} {year_} (мск)" in renewal_page and "Перейти к оплате" in renewal_page
    dual_order=pay(year,dual)
    later_order=pay(half,later)
    assert has_group(dual) and not has_group(early)
    for order,months in [(early_order,6),(dual_order,12)]:
        assert sql("""SELECT count(*) FROM access_purchase_rights r JOIN commerce_purchases p ON p.order_id=r.purchase_id
        WHERE r.purchase_id=:'o' AND r.kind IN ('club','community') AND r.expires_at=p.paid_at+make_interval(months=>:'m'::integer)""",o=order,m=months)=="2"
    assert len(call("community/club",early)["rows"])==1
    expect(403,"lessons/"+resource,session=early)
    select("include","material",resource)
    call("lessons/"+resource,early)
    resource_route=f"courses/{resource_course}/lessons/{resource}"
    call(resource_route+"/progress",later,{"completed":True})
    assert call(resource_route,later)["completed"] and call("lessons/"+resource,later)["completed"]
    expect(403,f"courses/{resource_course}/lessons/{sibling}",session=later)
    assert resource_course not in items(later)
    select("include","course",resource_course)
    select("archive","course",resource_course)
    assert resource_course not in items(later)
    expect(403,f"courses/{resource_course}/lessons/{sibling}",session=later)
    call(resource_route,later)
    lesson=f"courses/{cid}/lessons/{mid}"
    call(lesson,dual)
    call("lessons/"+mid,early)
    call("lessons/"+mid+"/progress",early,{"visit":True})
    call("lessons/"+mid+"/progress",early,{"completed":True})
    call(f"courses/{cid}/lessons/{preview}",new_member)
    select("archive","course",cid)
    assert items(dual)[cid]=="archived"
    new_order=pay(half,new_member)
    assert cid not in items(new_member)
    expect(403,lesson,session=new_member)
    expect(403,"lessons/"+mid,session=new_member)
    assert cid not in items(later) and items(early)[cid]=="archived"
    assert call(lesson,early)["completed"] and call("lessons/"+mid,early)["completed"]
    assert any(c["id"]==cid for c in call("courses/library",early)["courses"])
    assert page("/offers/"+single,early)[0].endswith("/courses/"+cid+"?published=1")
    expect(409,"commerce/orders",dict(id=str(uuid4()),offer=single),early)
    expect(403,lesson,session=later)
    assert "/offers/"+single in page("/offers/"+single,later)[0]
    select("include","course",cid)
    assert items(later)[cid]=="included" and call(lesson,early)["completed"]
    call(lesson,later)
    assert "Материалы" in page("/club",early)[1]
    assert "Палитра" in page("/club",early)[1]
    before_renewal=call("events/report",author)
    renewal=pay(year,early)
    renewed=call("events/report",author)
    assert renewed["repeatPayments"]==before_renewal["repeatPayments"]+1
    assert sum(c["repeatBuyers"] for c in renewed["cohorts"])==sum(c["repeatBuyers"] for c in before_renewal["cohorts"])+1
    assert sql("""SELECT r.expires_at=s.expires_at+interval '12 months' FROM access_purchase_rights r,access_purchase_rights s
    WHERE r.purchase_id=:'new' AND s.purchase_id=:'old' AND r.kind='club' AND s.kind='club'""",new=renewal,old=early_order)=="t"
    assert call("courses/club",early)["expires"]==forecast
    payment=next(p for p in call("commerce/payments",author) if p["order_id"]==early_order)
    call("support",author,dict(action="refund",connection="test",external_id=payment["external_id"]))
    wait(lambda:any(o["id"]==early_order and o["state"]=="refunded" for o in call("commerce/orders",early)))
    assert sql("""SELECT r.expires_at=p.paid_at+interval '12 months' FROM access_purchase_rights r
    JOIN commerce_purchases p ON p.order_id=r.purchase_id WHERE r.purchase_id=:'o' AND kind='club'""",o=renewal)=="t"
    assert items(early)[cid]=="included"
    def active_buyers():
        return sum(c["active"] for c in call("events/report",author)["cohorts"])
    retained=active_buyers()
    assert retained==sum(c["active"] for c in renewed["cohorts"])
    for order in [renewal,dual_order]:expire(order)
    assert active_buyers()==retained-2
    expect(403,lesson,session=early)
    expect(403,"lessons/"+resource,session=early)
    assert not call("community/club",early)["rows"] and not items(early)
    assert has_group(dual) and not call("community/club",dual)["rows"]
    call(lesson,dual)
    check_renewal_dates(new_member,new_order,tariff(1))
finally:
    output(*role,"revoke",data=email)
report=Path(".evidence")/("stand-"+revision)/"club.json"
report.parent.mkdir(parents=True,exist_ok=True)
actual="Предоплаты на 6 и 12 месяцев, повтор подтверждения и прибавление срока проверены в PostgreSQL. Архив учитывает начало курса через клуб по обеим ссылкам, включая старые события. Гостевой просмотр до вступления сохраняет ограничения архива. Выбранный материал и прогресс доступны из программы. Заказ показывает доступный курс или дату продления перед оплатой. После истечения сохранены отдельные курс и группа."
report.write_text(json.dumps(dict(revision=revision,result="passed",provider="controlled",actual=actual),ensure_ascii=False,indent=2))
register=Path(".evidence/feature-checks/40.json")
register.parent.mkdir(parents=True,exist_ok=True)
results=json.loads(register.read_text()) if register.exists() else {"evidence":[]}
results["evidence"].append(dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),result="passed",provider="controlled",actual=actual,reference="club.json"))
register.write_text(json.dumps(results,ensure_ascii=False,indent=2))
print("PASS",revision,actual)
