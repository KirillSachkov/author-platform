"""A separate course sale and club selection on a synthetic stand."""
from bank_server import start_bank
from datetime import datetime, timezone
import hashlib
import secrets
from urllib.error import HTTPError
import hmac
import json
import os
from urllib.request import Request, urlopen
from community_purchase import wait
from pathlib import Path
from uuid import uuid4
from club_terms_fixture import configure_club
from cabinet_fixture import account, accepted_purchase, expect, sql, output, publish_test_offer, revision, status, web

container = status["project"] + "-api-1"
profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
assert profile["TEST_BANK_URL"] == "http://api:9866/test"
def node(code):
    return output("docker", "exec", container, "node", "--input-type=module", "-e", code)
start_bank(container)
email, author = account()
_, member = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)

def course(action, **fields):
    return expect(200, "courses", dict(action=action, **fields), author)[1]

def page(path, session=member):
    with urlopen(Request(web+path, headers={"Cookie":session})) as response:
        return response.geturl(), response.read().decode()

def check_recording(course_id, mid, block):
    _, session = account()
    uid = expect(200, "account", session=session)[1]["accountId"]
    path = f"lessons/{mid}/recordings/{block}"
    expect(404, path, session=session)
    script = """
        import assert from "node:assert/strict";
        import { readFileSync } from "node:fs";
        import { handleCourses } from "./dist/apps/server/modules/catalogue/index.js";
        const {session, path, expected} = JSON.parse(readFileSync(0, "utf8"));
        const response = await handleCourses(new Request("http://localhost/api/v1/" + path, {
          headers: {cookie: session}
        }));
        assert.equal(response.status, expected);
        if (expected === 200) assert.deepEqual(await response.json(), {text:"Запись"});
        process.exit(0);
    """
    def check(expected):
        output("docker", "exec", "-i", "-e", "STAND_SERVER_PREVIEW=1", container,
               "node", "--input-type=module", "-e", script,
               data=json.dumps(dict(session=session, path=path, expected=expected)))
    def visits():
        return sql("SELECT count(*) FROM activity.event WHERE kind='lesson.opened' AND objects->>'account'=:'uid'", uid=uid)
    check(403)
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'uid',:'cid')", uid=uid, cid=course_id)
    expect(200, f"lessons/{mid}", session=session)
    assert visits() == "1"
    check(200)
    check(200)
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'uid' AND course_id=:'cid'", uid=uid, cid=course_id)
    check(403)
    assert visits() == "1"


def check_reader_view(lesson, course_id):
    # Run the actual catalogue handler against the stand DB in an isolated
    # process. Never enable preview mode on the shared API.
    script = """
        import assert from "node:assert/strict";
        import { readFileSync } from "node:fs";
        import { handleCourses } from "./dist/apps/server/modules/catalogue/index.js";
        const {author, member, lesson, course} = JSON.parse(readFileSync(0, "utf8"));
        async function read(session, view, method="GET", suffix="") {
          const cookie = session + "; author_reader_view=" + view;
          const path = lesson + suffix + (method === "POST" ? "/progress" : "");
          const request = new Request("http://localhost/api/v1/" + path, {
            method, headers: {cookie, "content-type":"application/json"},
            ...(method === "POST" ? {body:JSON.stringify({visit:true})} : {})
          });
          return (await handleCourses(request)).status;
        }
        assert.equal(await read(author,course),403);
        process.env.STAND_SERVER_PREVIEW = "1";
        assert.equal(await read(member,course),403);
        assert.equal(await read(author,"registered"),403);
        assert.equal(await read(author,crypto.randomUUID()),404);
        assert.equal(await read(author,course),200);
        assert.equal(await read(author,course,"POST"),403);
        assert.equal(await read(author,course,"GET","/playback/"+crypto.randomUUID()),403);
        process.exit(0);
    """
    def state():
        return sql("""SELECT
            (SELECT count(*) FROM access_course_grants WHERE course_id=:'cid'),
            (SELECT count(*) FROM learning_course_visits WHERE course=:'cid'),
            (SELECT count(*) FROM learning_lessons WHERE material=:'mid')""",
            cid=course_id, mid=lesson.split("/")[-1])
    before = state()
    output("docker", "exec", "-i", "-e", "STAND_SERVER_PREVIEW=0", container,
           "node", "--input-type=module", "-e", script,
           data=json.dumps(dict(author=author, member=member, lesson=lesson, course=course_id)))
    assert state() == before

def confirm(url, order):
    aid, reference = url.split("/")[-2:]
    body = json.dumps(dict(id=aid, reference=reference, amount=15000, currency="RUB", state="paid")).encode()
    signature = hmac.new(profile["TEST_BANK_SECRET"].encode(),body,"sha256").hexdigest()
    for _ in range(2):
        with urlopen(Request(web+"/integrations/payments/test",data=body,headers={"X-Payment-Signature":signature,"Content-Type":"application/json"})) as response:
            assert response.read()==b"OK"
    if os.getenv("TEST_LIGHT_STAND")=="1":
        node("import {processPurchases} from './dist/apps/server/modules/commerce/index.js'; await processPurchases()")
    wait(lambda:any(o["id"]==order and o["issued"] and o["payments"]==1 for o in expect(200,"commerce/orders",session=member)[1]))

try:
    configure_club(author)
    cid = course("create", title="Цвет и ритм")["id"]
    mid = course("addLesson", courseId=cid, version=1, title="Палитра", text="Тест", publish=True)["materialId"]
    block = expect(200, "materials", dict(action="append", materialId=mid,
        body=dict(kind="text", style="markdown", text="Запись")), author)[1]["draft"]["blocks"][-1]["id"]
    edition = expect(200, "materials", dict(action="read", materialId=mid), author)[1]["publication"]
    course("publishLessons", lessons=[dict(materialId=mid,version=edition["version"],
        visibility=dict(open=False,expectedGeneration=edition["generation"]))])
    course("publishProgramme", courseId=cid, version=2)
    check_recording(cid, mid, block)
    part = dict(kind="course", id=cid, title="Цвет и ритм", days=None)
    offer = publish_test_offer(dict(title="Цвет и ритм", parts=[part], amount=15000), author)["id"]
    sale = "commerce/course-sales"
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer), member)
    attempt = dict(order=order, connection="test", **accepted_purchase(order,member))
    off = dict(course=cid, selling=False)
    token = secrets.token_urlsafe(32)
    def delegated(code, body=None, cookie=None):
        headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"}
        if cookie:
            headers["Cookie"]=cookie
        request=Request(web+"/api/v1/"+sale,headers=headers,data=json.dumps(body).encode() if body else None)
        try:
            response=urlopen(request,timeout=10)
        except HTTPError as error:
            response=error
        with response:
            assert response.status==code, (response.status,code)
            return json.load(response)
    expect(200,"delegation/connect",{"fingerprint":hashlib.sha256(token.encode()).hexdigest()},author)
    try:
        assert delegated(200)==expect(200,sale,session=author)[1]
        delegated(200,off)
        assert not next(c for c in delegated(200) if c["course"]==cid)["selling"]
        delegated(200,dict(offer=offer,members=True))
        assert next(c for c in expect(200,sale,session=author)[1] if c["course"]==cid)["offers"][0]["members"]
        delegated(200,dict(offer=offer,members=False))
    finally:
        expect(200,"delegation/revoke",{},author)
    delegated(401)
    delegated(401,dict(course=cid,selling=True),cookie=author)
    assert not next(c for c in expect(200,sale,session=author)[1] if c["course"]==cid)["selling"]
    expect(403, sale, off, member)
    expect(200, sale, off, author)
    expect(404, "commerce/offers/"+offer, session=member)
    expect(409, "commerce/attempts", attempt, member)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=order)=="0"
    expect(200, sale, dict(course=cid, selling=True), author)
    expect(200, "commerce/offers/"+offer, session=member)
    club = publish_test_offer(dict(title="Клуб", amount=15000, parts=[
        dict(kind="club", id="00000000-0000-4000-8000-000000000040", title="Клуб", months=6, days=None)
    ]),author)["id"]
    membership = str(uuid4())
    expect(200, "commerce/orders", dict(id=membership, offer=club), member)
    confirm(expect(200, "commerce/attempts", dict(order=membership, connection="test", **accepted_purchase(membership,member)), member)[1]["url"], membership)
    lesson = f"courses/{cid}/lessons/{mid}"
    check_reader_view(lesson, cid)
    for included in (False, True):
        if included:
            expect(200,"courses/club",dict(kind="course",id=cid,action="include"),author)
        for selling in (False, True):
            expect(200, sale, dict(course=cid, selling=selling), author)
            expect(200 if included else 403, lesson, session=member)
            catalog = expect(200,"commerce/offers",session=member)[1]["offers"]
            assert any(o["id"]==offer for o in catalog)==selling
            expect(200 if selling else 404, "commerce/offers/"+offer, session=member)
    expect(200, "lessons/"+mid+"/progress", {"completed":True}, member)
    assert page("/offers/"+offer)[0].endswith("/courses/"+cid+"?published=1")
    assert "Купить навсегда" not in page("/orders/"+order)[1]
    assert "/offers/"+offer not in page("/offers")[1]
    expect(409, "commerce/attempts", attempt, member)
    limited = publish_test_offer(dict(title="На неделю", amount=15000, parts=[{**part,"days":7}]),author)["id"]
    expect(409, sale, dict(offer=limited, members=True), author)
    enable = dict(offer=offer, members=True)
    expect(403, sale, enable, member)
    expect(403, sale, session=member)
    for _ in range(2):
        expect(200, sale, enable, author)
    settings = next(c for c in expect(200,sale,session=author)[1] if c["course"]==cid)
    assert {o["id"]:o["members"] for o in settings["offers"]}=={offer:True,limited:None}
    assert f'data-member-sale="{offer}" data-enable="false"' in page("/author/payments?courses=1",author)[1]
    for path in ["/offers", "/offers/"+offer, "/orders/"+order]:
        html = page(path)[1]
        assert "Открыть курс" in html and "Купить навсегда" in html
        if path!="/offers":
            assert "по клубу" in html and "после окончания членства" in html
    other = str(uuid4())
    expect(200, "commerce/orders", dict(id=other, offer=offer), member)
    another = {**attempt,"order":other}
    expect(200, sale, dict(offer=offer,members=False), author)
    expect(409, "commerce/attempts", attempt, member)
    expect(200, sale, enable, author)
    # A browser tab opened before membership must refresh to show the difference.
    expect(409,"commerce/attempts",attempt,member)
    attempt["lifetimePurchase"] = another["lifetimePurchase"] = True
    url = expect(200,"commerce/attempts",attempt,member)[1]["url"]
    expect(409,"commerce/attempts",another,member)
    confirm(url,order)
    expect(409,"commerce/attempts",another,member)
    expect(409,"commerce/orders",dict(id=str(uuid4()),offer=offer),member)
    assert "Купить навсегда" not in page("/orders/"+other)[1]
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id IN (:'o',:'b')",o=order,b=other)=="1"
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o' AND kind='course' AND target_id=:'c' AND expires_at IS NULL AND revoked_at IS NULL",o=order,c=cid)=="1"
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'o'",o=membership)
    assert not expect(200,"courses/club",session=member)[1]["expires"]
    assert expect(200, lesson, session=member)[1]["completed"]
    expect(409,"commerce/orders",dict(id=str(uuid4()),offer=offer),member)
    second=course("create",title="Тон")["id"]
    extra={**part,"id":second,"title":"Тон"}
    bundle=publish_test_offer(dict(title="Два курса",parts=[part,extra],amount=15000),author)["id"]
    bundle_offer="commerce/offers/"+bundle
    assert expect(200,bundle_offer,session=member)[1]["offers"][0]["existingCourses"]==[dict(id=cid,basis="lifetime")]
    assert "«Цвет и ритм» уже доступен навсегда." in page("/offers/"+bundle)[1]
    stale=str(uuid4())
    expect(200,"commerce/orders",dict(id=stale,offer=bundle),member)
    second_sale=publish_test_offer(dict(title="Тон",parts=[extra],amount=15000),author)["id"]
    paid=str(uuid4())
    expect(200,"commerce/orders",dict(id=paid,offer=second_sale),member)
    confirm(expect(200,"commerce/attempts",dict(order=paid,connection="test",**accepted_purchase(paid,member)),member)[1]["url"],paid)
    expect(409,"commerce/orders",dict(id=str(uuid4()),offer=bundle),member)
    expect(409,"commerce/attempts",dict(order=stale,connection="test",**accepted_purchase(stale,member)),member)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'",o=stale)=="0"
    expect(200, sale, off, author)
    assert expect(200, lesson, session=member)[1]["completed"]
finally:
    output(*role, "revoke", data=email)

report=Path(".evidence")/("stand-"+revision)/"member-course.json"
report.parent.mkdir(parents=True,exist_ok=True)
actual="Четыре сочетания настроек, кабинет автора и API, старая ссылка и заказ проверены на синтетических данных. Две вкладки дали одну попытку оплаты. В PostgreSQL одно бессрочное право на этот курс. Отозванное подключение получает отказ на чтение и запись. В комплекте виден ранее оплаченный курс, повторная продажа целого комплекта закрыта. После завершения клуба и остановки продаж отметка урока сохранилась. Внешний банк и личная приёмка не проверялись."
entry=dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),result="passed",provider="controlled",actual=actual,reference=report.name)
report.write_text(json.dumps(entry,ensure_ascii=False,indent=2))
registry=Path(".evidence/feature-checks/116.json")
registry.parent.mkdir(parents=True,exist_ok=True)
record=json.loads(registry.read_text()) if registry.exists() else {"evidence":[]}
record["evidence"].append(entry)
registry.write_text(json.dumps(record,ensure_ascii=False,indent=2))
print("PASS", revision, actual)
