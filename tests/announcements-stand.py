"""A course announcement, effective audience, author MCP and controlled queue."""
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web

author_email, author = account()
_, student = account()
_, recipient = account()
student_id = expect(200, "account", session=student)[1]["accountId"]
recipient_id = expect(200, "account", session=recipient)[1]["accountId"]
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]
output(*role, "grant", data=author_email)
chat = str(int(uuid4().hex[:12], 16))
title = "Практикум " + uuid4().hex[:8]
news = "courses/announcements"
pref = "courses/news-preference"

def command(action, **fields):
    return expect(200, "courses", {"action": action, **fields}, author)[1]

def page(path, session=None, expected=200):
    try:
        response = urlopen(Request(web+path, headers={"Cookie":session} if session else {}), timeout=10)
    except HTTPError as err:
        response = err
    with response:
        assert response.status == expected, (path, response.status, expected)
        return response.read().decode()

def tick():
    return json.loads(output("docker", "exec", "-e", "API_URL=http://127.0.0.1:8080", api,
                        "node", "dist/apps/telegram/controlled.js", "tick"))

def state(operation):
    return sql("SELECT state FROM funnels.delivery WHERE announcement_id=:'id'", id=operation)

try:
    course = command("create", title="Синтетический курс")["id"]
    lesson = command("addLesson", courseId=course,version=1,title="Закрытый урок",text="Материал группы",publish=True)["materialId"]
    asset = expect(200, "materials", {"action":"upload","materialId":lesson,"mime":"application/octet-stream","data":"YWJj"}, author)[1]["assetId"]
    expect(200,"materials",{"action":"append","materialId":lesson,"body":{"kind":"file","text":"Закрытая тетрадь","assetId":asset}},author)
    version = expect(200,"materials",{"action":"read","materialId":lesson},author)[1]["publication"]["version"]
    file_lesson = command("addLesson",courseId=course,version=2,title="Памятка",text="Личная выдача",publish=True)["materialId"]
    chapter={"id":str(uuid4()),"title":"Глава о практике","lessons":[{"id":str(uuid4()),"materialId":mid} for mid in (lesson,file_lesson)]}
    command("save",courseId=course,version=3,entries=[chapter])
    command("publishLessons",lessons=[{"materialId":lesson,"version":version},{"materialId":file_lesson,"version":1}])
    command("publishProgramme",courseId=course, version=4)
    attachment = "/api/v1/lessons/"+lesson+"/assets/"+asset
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'a',:'c')",a=student_id,c=course)
    purchase=str(uuid4())
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES(:'p',:'a','course',:'c')",p=purchase,a=student_id,c=course)
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=recipient_id,m=file_lesson)
    sql("INSERT INTO identity.telegram_link(bot,account_id,telegram_id) VALUES('controlled',:'a',:'c')",a=student_id,c=chat)
    assert page(attachment,student)=="abc"
    expect(200,"lessons/"+file_lesson,session=recipient)
    assert expect(200,news,session=student)[1]=={"items":[]}
    reader_chat = str(int(chat)+1)
    sql("INSERT INTO identity.telegram_link(bot,account_id,telegram_id) VALUES('controlled',:'a',:'c')",a=recipient_id,c=reader_chat)
    # The same recipient can have the publication both personally and via the course.
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=student_id,m=file_lesson)
    def notify_readers(version):
        command("publishLessons",lessons=[{"materialId":file_lesson,"version":version}],notifyReaders=True)
    notify_readers(1)
    notify_readers(1)
    assert {tick()["chat"],tick()["chat"]} == {chat,reader_chat}
    assert tick()["kind"]=="idle" and expect(200,news,session=student)[1]=={"items":[]}
    expect(200,"materials",{"action":"append","materialId":file_lesson,"body":{"kind":"text","text":"Новая редакция","style":"paragraph"}},author)
    new_version=expect(200,"materials",{"action":"read","materialId":file_lesson},author)[1]["publication"]["version"]
    notify_readers(new_version)
    sql("DELETE FROM access_material_grants WHERE account_id=:'a' AND material_id=:'m'",a=recipient_id,m=file_lesson)
    assert tick()["chat"]==chat and tick()["kind"]=="idle"
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=recipient_id,m=file_lesson)
    base={"audience":{"courseId":course},"title":title,"text":"Встреча в четверг"}
    first=str(uuid4())
    route="/"+news+"/"+first
    command("announce",operationId=first,**base)
    assert not state(first)
    assert title in page("/",student) and title in page(route,student)
    assert title in page("/"+news+"?q="+quote(title),student)
    for unauthorized in (None,recipient):
        assert title not in page("/",unauthorized)
        assert route not in page("/"+news+"?q="+quote(title),unauthorized)
        page(route,unauthorized,404)
        page(attachment,unauthorized,403 if unauthorized else 401)
        expect(404,news+"/"+first,session=unauthorized)
        assert expect(200,news+"?q="+quote(title),session=unauthorized)[1]=={"items":[]}
    second=str(uuid4())
    payload={"action":"announce",**base,"operationId":second,"link":"/lessons/"+lesson,"notify":True}
    with TemporaryDirectory() as directory:
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],text=True,env=env).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
        try:
            replies=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],input=("programme "+json.dumps(payload)+"\n")*2,text=True,env=env)
            for reply in replies.splitlines():
                assert json.loads(reply)["structuredContent"]=={"id":second},reply
        finally:
            expect(200,"delegation/revoke",{},author)
    assert state(second)=="pending"
    for _ in range(25):
        job=tick()
        if job.get("chat")==chat: break
    assert job["chat"]==chat and title in job["text"] and state(second)=="delivered"
    def notify(**values):
        identifier=str(uuid4())
        command("announce",operationId=identifier,notify=True,**base,**values)
        return identifier
    pending=notify(publish=False)
    expect(200,pref,{"enabled":False},student)
    tick()
    assert state(pending)=="suppressed"
    assert not state(notify())
    expect(404,news+"/"+pending,session=student)
    assert title in page("/",student)
    expect(200,pref,{"enabled":True},student)
    pending=notify()
    sql("DELETE FROM access_course_grants WHERE account_id=:'a' AND course_id=:'c'",a=student_id,c=course)
    assert title in page(route,student)
    sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=purchase)
    tick()
    assert state(pending)=="suppressed"
    page(route,student,404)
    assert title not in page("/",student)
    page(attachment,student,403)
    club=str(uuid4())
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(:'p',:'a','club',:'c',now()+interval '1 month')",p=club,a=student_id,c=str(uuid4()))
    sql("INSERT INTO access_club_selection(kind,target_id) VALUES('course',:'c')",c=course)
    club_news=str(uuid4())
    command("announce",operationId=club_news,audience={"club":True},title="Встреча клуба",text="Только участникам")
    assert expect(200,news+"/"+club_news,session=student)[1]["items"][0]["id"]==club_news
    expect(404,news+"/"+club_news,session=recipient)
    assert title in page(route,student)
    pending=notify()
    event={"update_id":uuid4().int % 2**40,"message":{"chat":{"type":"private","id":int(chat)},"from":{"id":int(chat),"is_bot":False},"text":"/stop"}}
    output("docker","exec","-i","-e","API_URL=http://127.0.0.1:8080",api,"node","dist/apps/telegram/controlled.js",data=json.dumps(event))
    assert state(pending)=="suppressed" and not state(notify())
    assert tick()["text"]=="Рассылка отключена."
    sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=club)
    expect(403,"courses/"+course+"/lessons/"+lesson,session=student)
    print(json.dumps({"revision":revision,"provider":"controlled","MCP":True,"homeFeedSearchAndDirect":True,
                      "materialAudienceAndRevocation":True,"clubAudience":True,"stop":True,"protectedAttachments":True,"replayAndOverlappingRights":True,"preferenceAtDispatch":True,"revocationAtDispatch":True}))
finally:
    output(*role, "revoke", data=author_email)
