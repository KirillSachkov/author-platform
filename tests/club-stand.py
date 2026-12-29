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
from cabinet_fixture import accepted_purchase, publish_test_offer, account, expect, output, revision, sql, status, web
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
    # The buyer reads the Moscow day everywhere. The recorded mandate keeps the UTC date.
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
        assert f"следующее списание – {renewed}" in html and f'data-date="{year+1}-01-31"' in html
        assert f">До {until}</span>" in page("/club",buyer)[1],until

    # Only the current Moscow year may be omitted. Retry if the request crossed New Year.
    while True:
        year=current_year()
        set_expiry(f"{year}-12-31T21:00:00.000Z")
        club=page("/club",buyer)[1]
        if year==current_year():
            assert f">До 1 января {year+1}</span>" in club
            break

try:
    configure_club(author)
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
    assert f"{int(day)} {month} {year_}" in renewal_page and "Перейти к оплате" in renewal_page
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
    assert "Палитра" in page("/courses/library",early)[1]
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
actual="Предоплаты на 6 и 12 месяцев, повтор подтверждения и прибавление срока проверены в PostgreSQL. Архив учитывает начало курса через клуб по обеим ссылкам. Гостевой просмотр до вступления сохраняет ограничения архива. Выбранный материал и прогресс доступны из программы. Заказ показывает доступный курс или дату продления перед оплатой. После истечения сохранены отдельные курс и группа."
report.write_text(json.dumps(dict(revision=revision,result="passed",provider="controlled",actual=actual),ensure_ascii=False,indent=2))
register=Path(".evidence/feature-checks/40.json")
register.parent.mkdir(parents=True,exist_ok=True)
results=json.loads(register.read_text()) if register.exists() else {"evidence":[]}
results["evidence"].append(dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),result="passed",provider="controlled",actual=actual,reference="club.json"))
register.write_text(json.dumps(results,ensure_ascii=False,indent=2))
print("PASS",revision,actual)
