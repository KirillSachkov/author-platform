"""Live sessions through MCP, owner and learner APIs, durable queue and protected material routes."""
import json
import os
import subprocess
from datetime import datetime, timedelta, timezone
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web

author_email, author = account()
_, student = account()
_, outsider = account()
student_id = expect(200, "account", session=student)[1]["accountId"]
chat = str(int(uuid4().hex[:12], 16))
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]
output(*role, "grant", data=author_email)
path = "courses/live"
event = str(uuid4())
club_event = str(uuid4())
purchase = str(uuid4())
club_purchase = str(uuid4())
title = "Практика звука " + uuid4().hex[:6]
moment = lambda minutes: (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat(timespec="seconds")
meeting = "https://meet.example/" + uuid4().hex
def cmd(action, **fields):
    return expect(200, "courses", {"action": action, **fields}, author)[1]
def live(action, **fields):
    return cmd("live", command={"action": action, **fields})["items"]
def controlled(*args):
    return json.loads(output("docker", "exec", "-e", "API_URL=http://127.0.0.1:8080", api,
                            "node", "dist/apps/telegram/controlled.js", *args))
def next_for_student(command):
    # The full Harness reuses the controlled queue across scenarios.
    for _ in range(200):
        job = controlled(command)
        if job is None or job.get("kind") == "idle":
            return None
        if job.get("chat") == chat:
            return job
        if command == "reserve":
            controlled("dispatch", job["id"])
    raise AssertionError("Не удалось обработать очередь до сообщения участника")

def page(route, cookie):
    with urlopen(Request(web+route, headers={"Cookie": cookie}), timeout=10) as response:
        return response.read().decode()
def setting(name, enabled):
    expect(200,path+"/preferences/"+name,{"enabled":enabled},student)
def edit(action, version, **fields):
    return live(action,id=event,version=version,**fields)[0]
def number(kind, event_id=event):
    return int(sql("SELECT count(*) FROM funnels.delivery WHERE event_id=:'e' AND event_notice=:'k' AND recipient_account=:'a' AND state='delivered'",e=event_id,k=kind,a=student_id))
try:
    course = cmd("create", title="Мастерская интервью")["id"]
    cmd("publishProgramme",courseId=course,version=1)
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES(:'p',:'a','course',:'c')",p=purchase,a=student_id,c=course)
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(:'p',:'a','club',:'c',now()+interval '1 month')",p=club_purchase,a=student_id,c=str(uuid4()))
    sql("INSERT INTO access_club_selection(kind,target_id) VALUES('course',:'c')",c=course)
    sql("INSERT INTO identity.telegram_link(bot,account_id,telegram_id) VALUES('controlled',:'a',:'c')",a=student_id,c=chat)
    pref = {"enabled":True}
    first = live("schedule",id=event,audience={"courseId":course},title=title,at=moment(120),link=meeting)[0]
    live("schedule",id=club_event,audience={"club":True},title="Клубный разбор",at=moment(360),link=meeting)
    assert first["version"]==1 and not first["started"]
    assert title in page("/",student) and meeting not in page("/",student)
    assert meeting in page("/"+path+"/"+event,student)
    assert 'data-live="reschedule"' in page("/author/live/"+event,author)
    assert len([e for e in expect(200,path,session=student)[1]["items"] if e["id"]==event])==1
    expect(401,path+"/"+event)
    expect(404,path+"/"+event,session=outsider)
    expect(404,path+"/"+event+"/reminder",pref,outsider)
    expect(403,"courses",{"action":"live","command":{"action":"list"}},outsider)
    assert "Анонсы и начало эфиров" in page("/account", student)
    expect(200,path+"/"+event+"/reminder",pref,student)
    setting("announcements",False)
    edit("announce",1,notify=True)
    assert next_for_student("tick") is None and number("announce")==0
    assert title in page("/",student)
    # A revision read and change through the actual delegated MCP transport.
    with TemporaryDirectory() as directory:
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],text=True,env=env).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
        try:
            def mcp(operation):
                command={"action":"live","command":operation}
                raw=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],input="programme "+json.dumps(command)+"\n",text=True,env=env)
                reply=json.loads(raw)
                assert not reply.get("isError"),reply
                return reply["structuredContent"]["items"]
            row=next(e for e in mcp({"action":"list"}) if e["id"]==event)
            assert row["version"]==2
            changed=mcp({"action":"reschedule","id":event,"version":2,"title":title,"at":moment(30),"link":meeting})
            assert changed[0]["version"]==3
            # Reserve, then move it out of the one-hour window before transport.
            reserved=next_for_student("reserve");assert reserved["chat"]==chat
            edit("reschedule",3,title=title,at=moment(180),link=meeting)
            assert controlled("dispatch",reserved["id"])=="stale"
            assert next_for_student("tick") is None
            edit("reschedule",4,title=title,at=moment(45),link=meeting)
            reserved=next_for_student("reserve")
            expect(200,path+"/"+event+"/reminder",{"enabled":False},student)
            assert controlled("dispatch",reserved["id"])=="suppressed"
            edit("reschedule",5,title=title,at=moment(1440),link=meeting)
            expect(200,path+"/"+event+"/reminder",pref,student)
            assert next_for_student("tick") is None
            edit("reschedule",6,title=title,at=moment(45),link=meeting)
            assert next_for_student("tick")["chat"]==chat and number("reminder")==1
            assert next_for_student("tick") is None
            expect(200,"courses/news-preference",{"enabled":False},student)
            setting("announcements",True)
            mcp({"action":"start","id":event,"version":7,"notify":True})
            assert next_for_student("tick")["chat"]==chat and number("start")==1
            expect(409,"courses",{"action":"live","command":{"action":"start","id":event,"version":7,"notify":True}},author)
            assert next_for_student("tick") is None
            mid=expect(200,"materials",{"action":"create","title":"Запись разбора"},author)[1]["id"]
            cmd("publishLessons",lessons=[{"materialId":mid,"version":1}])
            expect(403,"lessons/"+mid,session=student)
            mcp({"action":"record","id":event,"version":8,"materials":[mid]})
        finally:
            expect(200,"delegation/revoke",{},author)
    # The address of a finished session opens its recording.
    assert f'data-bookmark="{mid}"' in page("/"+path+"/"+event,student)
    expect(200,"lessons/"+mid,session=student)
    assert any(c["id"]==mid for c in expect(200,"courses/knowledge",session=student)[1]["cards"])
    for category in (False, True):
        selected=str(uuid4())
        live("schedule",id=selected,audience={"courseId":course},title="Слушательская встреча",at=moment(45),link=meeting)
        selection=path+"/"+selected+"/reminder"
        expect(200,selection,pref,student)
        reserved=next_for_student("reserve")
        def toggle(enabled):
            if category:
                setting("reminders",enabled)
            else:
                expect(200,selection,{"enabled":enabled},student)
        toggle(False)
        assert controlled("dispatch",reserved["id"])=="suppressed"
        assert next_for_student("tick") is None
        toggle(True)
        assert next_for_student("tick")["chat"]==chat and number("reminder",selected)==1
        toggle(False)
        toggle(True)
        assert next_for_student("tick") is None and number("reminder",selected)==1
    # The club notification is reserved with an active right, revoked before sending.
    live("announce",id=club_event,version=1,notify=True)
    reserved=next_for_student("reserve");assert reserved["chat"]==chat
    sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=club_purchase)
    assert controlled("dispatch",reserved["id"])=="suppressed"
    expect(404,path+"/"+club_event,session=student)
    expect(200,path+"/"+event,session=student)
    live("start",id=club_event,version=2,notify=False)
    assert next_for_student("tick") is None
    sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=purchase)
    expect(404,path+"/"+event,session=student)
    expect(403,"lessons/"+mid,session=student)
    print(json.dumps({"revision":revision,"provider":"controlled","scheduleMCP":True,"overlap":True,
                      "rescheduleAfterReservation":True,"optionalDelivery":True,"manualStart":True,
                      "recordingInKnowledge":True,"revocationAtDispatch":True}))
finally:
    output(*role, "revoke", data=author_email)
