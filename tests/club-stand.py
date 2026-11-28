"""Exercise club purchases, live selection and independent rights through public operations."""
from datetime import timezone, datetime
import hmac
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4
from cabinet_fixture import account, expect, output, revision, sql, status, web
from community_purchase import wait

profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TEST_BANK_URL"] == "http://api:9866/test"
container=status["project"]+"-api-1"
output("docker","exec","-i",container,"sh","-c","cat > /tmp/club-bank.mjs",data=Path(__file__).with_name("commerce-bank-fixture.mjs").read_text())
output("docker","exec","-d",container,"node","/tmp/club-bank.mjs")
email,author=account()
role=["docker","exec","-i",container,"node","dist/apps/server/author.js"]
output(*role,"grant",data=email)
_,early=account()
_,later=account()
_,dual=account()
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
def publish(title,parts):return call("commerce/offers",author,dict(title=title,amount=40000,parts=parts))["id"]
def pay(offer,buyer):
    order=str(uuid4())
    call("commerce/orders",buyer,dict(id=order,offer=offer))
    url=call("commerce/attempts",buyer,dict(order=order,connection="test"))["url"]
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

try:
    cid,mid=new_course("Композиция")
    _,resource=new_course("Палитра")
    select("include","course",cid)
    expect(403,"courses/club",dict(kind="course",id=cid,action="archive"),early)
    single=publish("Композиция и группа",[dict(kind="course",id=cid,title="Композиция",days=None),dict(kind="community",id=group_id,title="Практикум",days=None)])
    def tariff(months):
        return publish(f"Клуб на {months} месяцев",[dict(kind="club",id=club_id,title="Клуб",days=None,months=months)])
    half,year=tariff(6),tariff(12)
    standalone=pay(single,dual)
    early_order=pay(half,early)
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
    call("lessons/"+resource,later)
    lesson=f"courses/{cid}/lessons/{mid}"
    call(lesson,early)
    call(lesson+"/progress",early,{"visit":True})
    call(lesson+"/progress",early,{"completed":True})
    select("archive","course",cid)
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
    renewal=pay(year,early)
    assert sql("""SELECT r.expires_at=s.expires_at+interval '12 months' FROM access_purchase_rights r,access_purchase_rights s
    WHERE r.purchase_id=:'new' AND s.purchase_id=:'old' AND r.kind='club' AND s.kind='club'""",new=renewal,old=early_order)=="t"
    payment=next(p for p in call("commerce/payments",author) if p["order_id"]==early_order)
    call("support",author,dict(action="refund",connection="test",external_id=payment["external_id"]))
    wait(lambda:any(o["id"]==early_order and o["state"]=="refunded" for o in call("commerce/orders",early)))
    assert sql("""SELECT r.expires_at=p.paid_at+interval '12 months' FROM access_purchase_rights r
    JOIN commerce_purchases p ON p.order_id=r.purchase_id WHERE r.purchase_id=:'o' AND kind='club'""",o=renewal)=="t"
    assert items(early)[cid]=="included"
    for order in [renewal,dual_order]:expire(order)
    expect(403,lesson,session=early)
    expect(403,"lessons/"+resource,session=early)
    assert not call("community/club",early)["rows"] and not items(early)
    assert has_group(dual) and not call("community/club",dual)["rows"]
    call(lesson,dual)
finally:
    output(*role,"revoke",data=email)
report=Path(".evidence")/("stand-"+revision)/"club.json"
report.parent.mkdir(parents=True,exist_ok=True)
actual="Предоплаты на 6 и 12 месяцев, повтор подтверждения и прибавление срока проверены в PostgreSQL. Клубный архив и прямая ссылка учитывают начало курса. После истечения сохранены отдельные курс и группа."
report.write_text(json.dumps(dict(revision=revision,result="passed",provider="controlled",actual=actual),ensure_ascii=False,indent=2))
register=Path(".evidence/feature-checks/40.json")
register.parent.mkdir(parents=True,exist_ok=True)
results=json.loads(register.read_text()) if register.exists() else {"evidence":[]}
results["evidence"].append(dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),result="passed",provider="controlled",actual=actual,reference="club.json"))
register.write_text(json.dumps(results,ensure_ascii=False,indent=2))
print("PASS",revision,actual)
