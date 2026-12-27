"""A course announcement, effective audience, author MCP and controlled queue."""
import json
import os
import subprocess
import time
from http.cookiejar import CookieJar
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen
from uuid import uuid4

from approved_message import approved_announcement
from cabinet_fixture import account, db, expect, output, revision, sql, status, web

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
    for _ in range(100):
        job=json.loads(output("docker", "exec", "-e", "API_URL=http://127.0.0.1:8080", api,
                        "node", "dist/apps/telegram/controlled.js", "tick"))
        if job.get("kind")=="idle" or job.get("chat") in contacts:
            return job
    raise AssertionError("Не удалось дождаться обработки очереди тестовых контактов")

def state(operation):
    return sql("SELECT state FROM funnels.delivery WHERE announcement_id=:'id'", id=operation)

def student_state(operation):
    # Other club members may have independent deliveries for the same announcement.
    return sql("""SELECT state FROM funnels.delivery WHERE announcement_id=:'id'
        AND recipient_account=:'buyer'""",id=operation,buyer=student_id)

def assert_change_precedes_dispatch(operation, statement, **variables):
    # Hold a real writer transaction open while the reserved job attempts admission.
    args=[item for key,value in variables.items() for item in ("-v",f"{key}={value}")]
    with subprocess.Popen(["docker","exec","-i",db,"psql","-XAtq","-U","platform","-v","ON_ERROR_STOP=1",*args],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as writer:
        writer.stdin.write("BEGIN;\n"+statement+";\nSELECT 'ready';\n")
        writer.stdin.flush()
        try:
            assert writer.stdout.readline().strip()=="ready"
            assert tick()["kind"]=="idle" and state(operation)=="pending"
        finally:
            writer.communicate("COMMIT;\n", timeout=10)
        assert writer.returncode==0
    deadline=time.monotonic()+10
    while state(operation)=="pending" and time.monotonic()<deadline:
        assert tick()["kind"]=="idle"
    assert state(operation)=="suppressed"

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
    unregistered,stopped = str(int(chat)+2),str(int(chat)+3)
    contacts={chat,reader_chat,unregistered,stopped}
    source="news_"+uuid4().hex[:12]
    def funnel(action,**fields):
        return expect(200,"funnels",{"action":action,**fields},author)[1]
    draft={"title":"Личная памятка","material":{"publicationId":file_lesson,"days":2,"renewable":True},
           "first":"end","steps":[{"id":"end","text":"Готово","delaySeconds":0}]}
    saved=funnel("save",slug=source,expectedRevision=0,draft=draft)
    version=funnel("publish",slug=source,expectedRevision=saved["revision"])
    funnel("entry",source=source,versionId=version["versionId"])
    def message(chat_id,text):
        event={"update_id":uuid4().int % 2**40,"message":{"chat":{"type":"private","id":int(chat_id)},"from":{"id":int(chat_id),"is_bot":False},"text":text}}
        return json.loads(output("docker","exec","-i","-e","API_URL=http://127.0.0.1:8080",api,"node","dist/apps/telegram/controlled.js",data=json.dumps(event)))
    for contact in (chat,unregistered,stopped):
        assert message(contact,"/start f_"+source)["kind"]=="queued"
        assert tick()["chat"]==contact
        update_choice=message(contact,"/subscribe")
        assert update_choice["kind"]=="queued"
        assert tick()["text"]=="Готово"
    def notify_readers(version):
        command("publishLessons",lessons=[{"materialId":file_lesson,"version":version}],notifyReaders=True)
    notify_readers(1)
    notify_readers(1)
    jobs=[tick() for _ in range(4)]
    assert {job.get("chat") for job in jobs}=={chat,reader_chat,unregistered,stopped}
    for contact in (unregistered,stopped):
        url=next(job["text"].splitlines()[-1] for job in jobs if job["chat"]==contact)
        assert url.startswith(web+"/lessons/"+file_lesson+"?delivery=")
        with build_opener(HTTPCookieProcessor(CookieJar())).open(url) as lesson_page:
            assert "Личная выдача" in lesson_page.read().decode()
    assert sql("SELECT count(*) FROM identity.telegram_link WHERE telegram_id IN (:'u',:'s')",u=unregistered,s=stopped)=="0"
    assert tick()["kind"]=="idle" and expect(200,news,session=student)[1]=={"items":[]}
    expect(200,"materials",{"action":"append","materialId":file_lesson,"body":{"kind":"text","text":"Новая редакция","style":"paragraph"}},author)
    new_version=expect(200,"materials",{"action":"read","materialId":file_lesson},author)[1]["publication"]["version"]
    notify_readers(new_version)
    sql("UPDATE access_publication_deliveries SET expires_at=now()-interval '1 second' WHERE recipient=:'chat' AND material_id=:'m' AND received_at IS NOT NULL",chat=unregistered,m=file_lesson)
    message(stopped,"/stop")
    sql("DELETE FROM access_material_grants WHERE account_id=:'a' AND material_id=:'m'",a=recipient_id,m=file_lesson)
    returned=[tick(),tick()]
    assert {job["chat"] for job in returned}=={chat,stopped} and next(job for job in returned if job["chat"]==stopped)["text"]=="Рассылка отключена." and tick()["kind"]=="idle"
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=recipient_id,m=file_lesson)
    # A linked reader who actively wants updates for their free handout
    # still has no entitlement to the course or its private announcements.
    assert expect(200,pref,{"enabled":True},recipient)[1]=={"enabled":True}
    expect(200,"lessons/"+file_lesson,session=recipient)
    expect(403,"courses/"+course+"/lessons/"+lesson,session=recipient)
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
        # A reader without the site is sent to the received materials.
        assert title not in page(route,unauthorized,200 if unauthorized else 404)
        page(attachment,unauthorized,403 if unauthorized else 401)
        expect(404,news+"/"+first,session=unauthorized)
        assert expect(200,news+"?q="+quote(title),session=unauthorized)[1]=={"items":[]}
    second=str(uuid4())
    payload={"action":"announce",**base,"operationId":second,"link":"/lessons/"+lesson,"notify":True}
    expect(400,"courses",payload,author)
    expect(400,"courses",dict(payload,publish=False),author)
    pending=approved_announcement(author,payload)
    assert pending["approval"]["audience"]==1 and pending["approval"]["destination"]==course
    expect(409,"courses",dict(pending,text="Новый текст"),author)
    expect(409,"courses",pending,author)
    changed=approved_announcement(author,payload)
    expect(200,pref,{"enabled":False},student)
    expect(409,"courses",changed,author)
    expect(200,pref,{"enabled":True},student)
    expect(409,"courses",changed,author)
    assert not state(second) and tick()["kind"]=="idle"
    with TemporaryDirectory() as directory:
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],text=True,env=env).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
        try:
            client=["node","dist/tests/mcp-sdk-client.js"]
            review={"action":"reviewAnnouncement",**{k:v for k,v in payload.items() if k!="action"}}
            result=json.loads(subprocess.check_output(client,input="programme "+json.dumps(review)+"\n",text=True,env=env))["structuredContent"]
            assert result["approval"]["audience"]==1 and title in result["body"] and second in result["body"]
            payload.update(approval=result["approval"],confirmed=True)
            replies=subprocess.check_output(client,input=("programme "+json.dumps(payload)+"\n")*2,text=True,env=env)
            for reply in replies.splitlines():
                assert json.loads(reply)["structuredContent"]=={"id":second},reply
        finally:
            expect(200,"delegation/revoke",{},author)
    assert state(second)=="pending"
    assert sql("""SELECT recipient_account=:'buyer' AND contact_id=:'chat'
        FROM funnels.delivery WHERE announcement_id=:'id'""",buyer=student_id,chat=chat,id=second)=="t"
    for _ in range(25):
        job=tick()
        if job.get("chat")==chat: break
    assert job["chat"]==chat and title in job["text"] and state(second)=="delivered"
    assert title not in page("/"+news+"/"+second,recipient)
    assert tick()["kind"]=="idle"
    def notify(**values):
        identifier=str(uuid4())
        draft=dict(operationId=identifier,notify=True,**base,**values)
        expect(200,"courses",approved_announcement(author,draft),author)
        return identifier
    pending=notify(publish=False)
    assert_change_precedes_dispatch(pending,
        "INSERT INTO funnels.news_preference VALUES(:'a',false) ON CONFLICT(account_id) DO UPDATE SET enabled=false",a=student_id)
    assert expect(200,pref,session=student)[1]=={"enabled":False}
    assert not state(notify())
    expect(404,news+"/"+pending,session=student)
    assert title in page("/",student)
    expect(200,pref,{"enabled":True},student)
    pending=notify()
    sql("DELETE FROM access_course_grants WHERE account_id=:'a' AND course_id=:'c'",a=student_id,c=course)
    assert title in page(route,student)
    assert_change_precedes_dispatch(pending,
        "UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=purchase)
    assert title not in page(route,student)
    assert title not in page("/",student)
    page(attachment,student,403)
    club=str(uuid4())
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(:'p',:'a','club',:'c',now()+interval '1 month')",p=club,a=student_id,c=str(uuid4()))
    sql("INSERT INTO access_club_selection(kind,target_id) VALUES('course',:'c')",c=course)
    club_news=str(uuid4())
    command("announce",operationId=club_news,audience={"club":True},title="Встреча клуба",text="Только участникам")
    assert expect(200,news+"/"+club_news,session=student)[1]["items"][0]["id"]==club_news
    expect(404,news+"/"+club_news,session=recipient)
    # Home shows what is pinned. The announcement itself stays at its address.
    assert "Встреча клуба" in page("/",student)
    pin={"action":"pinAnnouncement","id":club_news,"pinned":False}
    expect(403,"courses",pin,student)
    expect(200,"courses",pin,author)
    assert "Встреча клуба" not in page("/",student)
    assert "Встреча клуба" in page("/courses/announcements/"+club_news,student)
    expect(200,"courses",{**pin,"pinned":True},author)
    assert "Встреча клуба" in page("/",student)
    expect(404,"courses",{**pin,"id":str(uuid4())},author)
    assert title in page(route,student)
    pending=notify()
    event={"update_id":uuid4().int % 2**40,"message":{"chat":{"type":"private","id":int(chat)},"from":{"id":int(chat),"is_bot":False},"text":"/stop"}}
    output("docker","exec","-i","-e","API_URL=http://127.0.0.1:8080",api,"node","dist/apps/telegram/controlled.js",data=json.dumps(event))
    assert student_state(pending)=="suppressed" and not student_state(notify())
    assert sql("""SELECT count(*) FROM funnels.delivery
        WHERE announcement_id=:'id' AND recipient_account=:'reader'""",
        id=pending,reader=recipient_id)=="0"
    assert tick()["text"]=="Рассылка отключена."
    sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=club)
    expect(403,"courses/"+course+"/lessons/"+lesson,session=student)
    print(json.dumps({"revision":revision,"provider":"controlled","MCP":True,"homeFeedSearchAndDirect":True,
                      "freeReaderHasHandout":True,"freeReaderDeniedCourseAndNews":True,"onlyStudentQueuedAndNotified":True,
                      "unregisteredAccessAndRevocation":True,"materialAudienceAndRevocation":True,"clubAudience":True,"stop":True,"protectedAttachments":True,"replayAndOverlappingRights":True,"concurrentWriterBeforeAdmission":True,"preferenceAtDispatch":True,"revocationAtDispatch":True}))
finally:
    output(*role, "revoke", data=author_email)
