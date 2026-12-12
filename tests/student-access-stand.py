"""Compare support and learner access when the student has no paid or manually issued offer."""
from http.cookies import SimpleCookie
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import json
import os
import subprocess
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web

owner_email, owner = account()
student_email, student = account()
student_id = expect(200, "account", session=student)[1]["accountId"]
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]

def command(path, action, **fields):
    return expect(200, path, dict(action=action, **fields), owner)[1]

def course_with_lesson(title):
    course = command("courses", "create", title=title)["id"]
    lesson = command("courses", "addLesson", courseId=course, version=1, title=title, text="Задание", publish=True)["materialId"]
    command("courses", "publishProgramme", courseId=course, version=2)
    return course, lesson

def card():
    return command("support", "student", accountId=student_id)["bases"]

def check_basis(bases, target, source, active):
    matches = [(b,r) for b in bases for r in b["rights"] if r["target"] == target and b.get("source") == source]
    assert len(matches) == 1 and matches[0][1]["active"] == active, (target,source,active,matches)
    return matches[0][0]

def lesson(lesson_id, active):
    expect(200 if active else 403,"lessons/"+lesson_id,session=student)

output(*role, "grant", data=owner_email)
try:
    course, course_lesson = course_with_lesson("Основы черчения")
    _, material = course_with_lesson("Контур")
    _, promo = course_with_lesson("Линия")
    product = expect(200,"commerce/offers",{"title":"Практикум","amount":4400,"parts":[
        {"kind":"course","id":course,"title":"Основы черчения","days":None}]},owner)[1]["id"]
    directory_result=command("support","students",query=student_email)
    assert directory_result["students"]==[dict(accountId=student_id,email=student_email,telegram=None)]
    assert command("support","student",accountId=student_id)["purchases"]==[]
    assert card()==[]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'a',:'c')",a=student_id,c=course)
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=student_id,m=material)
    for target, check in [(course,course_lesson),(material,material)]:
        check_basis(card(),target,"direct",True)
        lesson(check,True)
    assert command("support","remind",accountId=student_id,idempotencyKey=str(uuid4())) == {"state":"delivered"}
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'a'; UPDATE access_material_grants SET expires_at=now() WHERE account_id=:'a';",a=student_id)
    for target, check in [(course,course_lesson),(material,material)]:
        check_basis(card(),target,"direct",False)
        lesson(check,False)
    assert command("support","remind",accountId=student_id,idempotencyKey=str(uuid4())) == {"state":"skipped"}

    # A previously completed, attributed delivery still belongs to this cabinet after unlinking.
    contact=str(uuid4().int%1000000000+1)
    delivery=str(uuid4())
    source="song_"+uuid4().hex[:8]
    sql("""
      INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES(:'a',:'person','controlled');
      INSERT INTO access_publication_deliveries(id,bot,recipient,source,material_id,received_at,grant_id,renewable)
        VALUES(:'id','controlled',:'person',:'source',:'m',now(),:'id',false);
      SELECT activity.append('delivery.delivered',:'id',jsonb_build_object('kind','material','entryUpdate',1,
        'contact',activity.contact_ref('controlled',:'person'),'source',:'source','delivery',:'id'::uuid));
      DELETE FROM identity.telegram_link WHERE account_id=:'a' AND bot='controlled';
      """,a=student_id,person=contact,id=delivery,source=source,m=promo)
    basis=check_basis(card(),promo,"publication",True)
    assert basis["id"]==delivery and basis["title"]==source
    lesson(promo,True)
    assert command("support","remind",accountId=student_id,idempotencyKey=str(uuid4()))=={"state":"delivered"}
    sql("UPDATE access_publication_deliveries SET expires_at=now() WHERE id=:'id'",id=delivery)
    check_basis(card(),promo,"publication",False)
    lesson(promo,False)
    assert command("support","remind",accountId=student_id,idempotencyKey=str(uuid4()))=={"state":"skipped"}
    page=web+"/author/support/students/"+student_id
    for identity,expected in [(owner,200),(student,403),("",401)]:
        try:
            response=urlopen(Request(page,headers={"Cookie":identity}))
        except HTTPError as error:
            response=error
        with response:
            assert response.status==expected
            html=response.read().decode()
            assert (student_email in html)==(expected==200)
    expect(403,"support",dict(action="students",query=student_email),student)
    expect(401,"support",dict(action="student",accountId=student_id))
    expect(404,"support",dict(action="student",accountId=str(uuid4())),owner)
    if os.environ.get("TEST_STUDENT_BROWSER")=="1":
        session=output("agent-browser","session","id","--scope","worktree","--prefix","support68")
        def browser(*args):
            return output("agent-browser","--namespace","kirill-agents","--session",session,*args)
        try:
            for name,value in SimpleCookie(owner).items():
                browser("cookies","set",name,value.value,"--url",web,"--http-only")
            browser("open",web+"/author/support")
            browser("click",'a[href="/author/support/students"]')
            browser("fill",'input[name=query]',student_email)
            browser("click",'#support-search button')
            browser("click",'a[href="/author/support/students/'+student_id+'"]')
            browser("wait","--text","Основания доступа")
            browser("set","viewport","390","844")
            assert json.loads(browser("eval","document.documentElement.scrollWidth <= innerWidth","--json"))["data"]["result"]
            folder=Path(".evidence")/("stand-"+revision)/"student-support"
            folder.mkdir(parents=True,exist_ok=True)
            browser("screenshot",str((folder/"student-without-order-390.png").resolve()))
        finally:
            browser("close")
    request=dict(action="previewGrant",offer=product,recipients=dict(list=[student_id]),days=None,
                 startsAt="2026-03-01T10:00:00.000Z",reason="Практикум")
    grant=dict(request,action="applyGrant",token=command("support",**request)["token"],idempotencyKey=str(uuid4()))
    with TemporaryDirectory() as directory:
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],env=env,text=True).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},owner)
        try:
            commands=[dict(action="students",query=student_email),dict(action="student",accountId=student_id),grant]
            raw=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],env=env,text=True,
                input="".join(json.dumps(c)+"\n" for c in commands),timeout=60)
            found,opened,receipt=[json.loads(line)["structuredContent"] for line in raw.splitlines()]
            assert found==directory_result and opened["purchases"]==[] and opened["bases"]
        finally:
            expect(200,"delegation/revoke",{},owner)
    assert command("support",**grant)==receipt
    lesson(course_lesson,True)
    basis=receipt["issued"][0]["basis"]
    assert command("support","revoke",accountId=student_id,basis=basis)==dict(basis=basis)
    lesson(course_lesson,False)
    assert expect(200,"commerce/orders",session=student)[1]==[]
    print(json.dumps({"revision":revision,"directCourse":True,"personalMaterial":True,"attributedPublication":True,
                      "expiry":True,"emailEligibility":True,"provider":"controlled"}))
finally:
    output(*role, "revoke", data=owner_email)
