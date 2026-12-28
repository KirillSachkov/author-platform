"""A private delivery before signup, linked desktop library, repeat and independent rights."""
import json
import os
import subprocess
from http.cookiejar import CookieJar
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlparse
from urllib.request import build_opener, HTTPCookieProcessor, Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4
from message_guards import synthetic_clip
from identity_fixture import account, begin, bot, decide, expect, output, revision, sql, start, status, update, user, web

email, author = account()
buyer_email, buyer = account()
_, other = account()
role = ["docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js"]
output(*role, "grant", data=email)
def author_command(path, action, **fields):
    return expect(200,path,dict(action=action,**fields),author)[1]

def cards(session, **filters):
    return expect(200,"courses/knowledge?"+urlencode(filters),session=session)[1]["cards"]

def tick():
    return json.loads(output("docker","exec",bot,"node","dist/apps/telegram/controlled.js","tick"))

def issue(source, update_id=None):
    update(user, "/start f_"+source, update_id=update_id)
    for _ in range(30):
        job=tick()
        if job.get("chat")==str(user) and job["text"]!="Продолжение":
            return job["text"]
    raise AssertionError("Publication not delivered")

def file(path, session, expected):
    try:
        response=urlopen(Request(web+path,headers={"Cookie":session}),timeout=10)
    except HTTPError as error:
        response=error
    with response:
        assert response.status==expected,(response.status,expected)
        if expected==200:
            assert response.read()==b"abc"

def prepare_mcp(env, command):
    raw=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],input="funnel "+json.dumps(command)+"\n",text=True,env=env)
    result=json.loads(raw)
    assert not result.get("isError"),result
    return result["structuredContent"]

try:
    mid=author_command("materials","create",title="Шаблон наблюдения")["id"]
    asset=author_command("materials","upload",materialId=mid,mime="application/octet-stream",data="YWJj")["assetId"]
    author_command("materials","append",materialId=mid,body={"kind":"file","text":"Рабочий шаблон","assetId":asset})
    version=author_command("materials","read",materialId=mid)["publication"]["version"]
    author_command("courses","publishLessons",lessons=[{"materialId":mid,"version":version}])
    hidden_course=author_command("courses","create",title="Программа наблюдений")["id"]
    hidden=author_command("courses","addLesson",courseId=hidden_course,version=1,title="Второе наблюдение",text="Закрытая страница",publish=True)["materialId"]
    author_command("courses","publishProgramme",courseId=hidden_course,version=2)
    route="lessons/"+mid
    attachment="/api/v1/"+route+"/assets/"+asset
    ref="knowledge_"+uuid4().hex[:10]
    draft={"title":"После выдачи","first":"end","steps":[{"id":"end","text":"Продолжение","delaySeconds":0}],
           "material":{"publicationId":mid,"days":2,"renewable":True}}
    assert hidden not in json.dumps(cards(buyer)) and mid not in json.dumps(cards(buyer))
    expect(401,"courses/cabinet")
    cabinet=expect(200,"courses/cabinet",session=buyer)[1]
    assert (cabinet["courses"],cabinet["mine"],cabinet["navigator"],cabinet["author"])==([],0,False,False)
    assert cards(buyer,q="Невозможная строка поиска")==[]
    with TemporaryDirectory() as directory:
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],text=True,env=env).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
        try:
            saved=prepare_mcp(env,dict(action="save",slug=ref,expectedRevision=0,draft=draft))
            published=prepare_mcp(env,dict(action="publish",slug=ref,expectedRevision=saved["revision"]))
            prepare_mcp(env,dict(action="entry",source=ref,versionId=published["versionId"]))
        finally:
            expect(200,"delegation/revoke",{},author)
    assert author_command("funnels","preview",slug=ref)["draft"]["material"]==draft["material"]
    ident=int(uuid4().hex[:12],16)
    link=next(line for line in issue(ref,ident).splitlines() if line.startswith(web))
    assert urlparse(link).netloc==urlparse(web).netloc and urlparse(link).path=="/"+route
    guest=build_opener(HTTPCookieProcessor(CookieJar()))
    html=guest.open(link).read().decode()
    assert "Рабочий шаблон" in html and "Скопировать для агента" in html and "К курсу" not in html
    assert tick()["text"]=="Продолжение" and tick()["kind"]=="idle"
    def metrics():
        return next(s for s in author_command("funnels","list")["sources"] if s["source"]==ref)
    assert metrics()["opened"]==0 and metrics()["subscriptions"]==0
    guest.open(Request(web+"/api/v1/"+route+"/opened",data=b"{}",headers={"Content-Type":"application/json","Origin":web})).close()
    assert metrics()["opened"]==1 and metrics()["starts"]==1
    assert guest.open(web+attachment).read()==b"abc"
    expect(401,route)
    file(attachment,other,403)
    proof,token=begin("link",buyer)
    start(user,token);decide(user,proof);expect(200,"auth/telegram/complete",proof,buyer)
    _,desktop=account(buyer_email)
    received=[c for c in cards(desktop,filter="received") if c["id"]==mid]
    assert len(received)==1 and received[0]["received"][0]["source"]==ref
    assert received[0]["funnel"] is True
    original=received[0]["received"][0]["expires"]
    assert received[0]["route"]=="/"+route and not received[0]["saved"] and hidden not in json.dumps(received)
    expect(200,route,session=desktop)
    assert all(c["id"]!=mid for c in cards(desktop,filter="saved"))
    expect(200,route+"/bookmark",{"saved":True},desktop)
    assert sum(c["id"]==mid for c in cards(buyer,filter="saved"))==1
    expect(200,route+"/bookmark",{"saved":False},buyer)
    update(user,"/start f_"+ref,update_id=ident)
    issue(ref)
    report=author_command("funnels","list",statistics=True)
    stats=next(row for row in report["materials"] if row["id"]==mid)
    assert stats["people"]==1 and stats["links"]==2 and stats["opened"]==1 and stats["engaged"]==1, stats
    received=[c for c in cards(desktop,filter="received") if c["id"]==mid]
    assert len(received)==1 and not received[0]["saved"] and received[0]["received"][0]["expires"]==original
    assert mid not in json.dumps(cards(other)) and hidden not in json.dumps(cards(desktop,q="наблюдение"))
    uid=expect(200,"account",session=desktop)[1]["accountId"]
    sql("UPDATE access_publication_deliveries SET expires_at=now()-interval '1 second' WHERE source=:'source' AND received_at IS NOT NULL",source=ref)
    expired=next(c for c in cards(desktop,filter="received") if c["id"]==mid)
    assert expired["route"] is None and expired["repeat"].endswith("f_"+ref)
    # A closed card keeps its name and loses the text of the publication.
    assert "fact" not in expired
    file(attachment,desktop,403)
    try:
        guest.open(web+attachment)
        raise AssertionError("Expired guest delivery opened attachment")
    except HTTPError as error:
        assert error.code==401
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES (:'u',:'m')",u=uid,m=mid)
    file(attachment,desktop,200)
    assert next(c for c in cards(desktop,filter="received") if c["id"]==mid)["repeat"] is None
    sql("DELETE FROM access_material_grants WHERE account_id=:'u' AND material_id=:'m'",u=uid,m=mid)
    issue(ref);file(attachment,desktop,200)
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')",u=uid,c=hidden_course)
    assert [c["id"] for c in cards(desktop,q="Второе наблюдение")]==[hidden]
    assert [c for c in cards(other,q="Второе наблюдение")]==[]
    titles=["Композиция и цвет","Практика композиции","Программа за кадром"]
    contexts=[]
    for title in titles:
        course=author_command("courses","create",title=title)["id"]
        entries=[{"id":str(uuid4()),"materialId":mid} for _ in range(2)]
        author_command("courses","save",courseId=course,version=1,entries=entries)
        author_command("courses","publishProgramme",courseId=course,version=2)
        contexts.append({"id":course,"title":title})
    for context in contexts[:2]:
        sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')",u=uid,c=context["id"])
    for title in titles[:2]:
        shared=[c for c in cards(desktop,q=title) if c["id"]==mid]
        assert len(shared)==1 and sorted(shared[0]["courses"],key=lambda c:c["title"])==contexts[:2],shared
        assert contexts[2]["id"] not in json.dumps(shared)
    assert cards(desktop,q=titles[2])==[]
    check = "actions_"+uuid4().hex[:10]
    def branch(kind,target,yes):
        return {"id":kind.lower(),"text":kind,"delaySeconds":0,
                "branch":{"kind":kind,"target":target,"yes":yes,"no":"wrong"}}
    actions = draft | {"first":"entered","steps":[branch("entered",ref,"lessonopened"),
        branch("lessonOpened",mid,"access"),branch("access",hidden_course,"yes"),
        {"id":"yes","text":"Есть доступ","delaySeconds":0},
        {"id":"wrong","text":"Условие не выполнено","delaySeconds":0}]}
    author_command("funnels","save",slug=check,expectedRevision=0,draft=actions)
    version = author_command("funnels","publish",slug=check,expectedRevision=1)["versionId"]
    author_command("funnels","entry",source=check,versionId=version)
    # Isolate the branches from the introduction of the first material.
    sql("UPDATE funnels.contact SET introduction=NULL WHERE bot='controlled' AND id=:'user'",user=str(user))
    issue(check)
    update(user,"/subscribe")
    for expected in ["entered","lessonOpened","access","Есть доступ"]:
        assert tick()["text"] == expected
    mini = "mini_"+uuid4().hex[:10]
    mini_draft = draft | {"material":{"publicationId":mid,"following":[hidden],"days":1,"renewable":False}}
    author_command("funnels","save",slug=mini,expectedRevision=0,draft=mini_draft)
    version = author_command("funnels","publish",slug=mini,expectedRevision=1)["versionId"]
    author_command("funnels","entry",source=mini,versionId=version)
    contact = 12800001
    update(contact,"/start f_"+mini)
    delivered = []
    for _ in range(30):
        job = tick()
        if job.get("chat") == str(contact):
            delivered.append(job["text"])
            # Only a material carries the button to the channel.
            assert bool(job.get("buttons")) == (job["text"] != "Продолжение"), job
            if len(delivered)==2: update(contact,"/subscribe")
            if len(delivered) == 3:
                break
    assert len(delivered) == 3 and delivered[2] == "Продолжение", delivered
    for message,material,content in zip(delivered,[mid,hidden],["Рабочий шаблон","Закрытая страница"]):
        link = next(line for line in message.splitlines() if line.startswith(web))
        assert urlparse(link).path == "/lessons/"+material
        assert content in build_opener(HTTPCookieProcessor(CookieJar())).open(link).read().decode()
    sql("UPDATE access_publication_deliveries SET expires_at=now()-interval '1 second' WHERE source=:'source' AND received_at IS NOT NULL",source=mini)
    for stopped in (False, True):
        if stopped:
            author_command("funnels","stop",versionId=version)
        update(contact,"/start f_"+mini)
        notice=tick()
        assert notice["chat"]==str(contact) and notice["text"]=="Выдача этого материала завершена.",notice
        assert tick()["kind"]=="idle"
    from concurrent.futures import ThreadPoolExecutor
    concurrent=contact+1
    another=ref+"_alt"
    author_command("funnels","entry",source=another,versionId=published["versionId"])
    with ThreadPoolExecutor(max_workers=2) as executor:
        list(executor.map(lambda source:update(concurrent,"/start f_"+source),[ref,another]))
    # Two materials and one introduction. A later subscription adds nothing.
    jobs=[tick() for _ in range(3)]
    assert {job["chat"] for job in jobs}=={str(concurrent)} and [job["text"] for job in jobs].count("Продолжение")==1,jobs
    with ThreadPoolExecutor(max_workers=2) as executor:
        list(executor.map(lambda _:update(concurrent,"/subscribe"),range(2)))
    assert tick()["kind"]=="idle"
    author_command("courses/club/guides","categorize",ids=[mid],category="Наблюдения")
    def review():
        identity=str(uuid4())
        target=dict(kind="broadcast",source=ref,publicationId=mid,topic="Наблюдения",excludeClub=True,recipients="all")
        message=dict(title="Продолжение",body=dict(text="Следующий выпуск"),target=target,sendAt=None)
        saved=author_command("funnels","compose",id=identity,expectedRevision=0,draft=message)
        version=dict(id=identity,expectedRevision=saved["revision"])
        plan=author_command("funnels","review",**version)["approval"]
        assert plan["eligible"]==[str(user)] and plan["audience"]==1
        operation=str(uuid4())
        author_command("funnels","confirm",**version,operationId=operation,approval=plan,confirmed=True)
        return operation
    review()
    assert tick()["chat"]==str(user) and tick()["kind"]=="idle"
    operation=review()
    sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES (:'p',:'u','club','00000000-0000-4000-8000-000000000040',NULL)",p=str(uuid4()),u=uid)
    assert tick()["kind"]=="idle"
    assert author_command("funnels","status",operationId=operation)["deliveries"]=={"suppressed":1}
    update(user,"/stop")
    assert tick()["text"]=="Рассылка отключена."
    issue(ref)
    assert tick()["kind"]=="idle"
    update(user,"/subscribe")
    assert tick()["kind"]=="idle"
    assert metrics()["subscriptions"]>=1
    # A card is the entry itself. It must not be queued again as an introduction.
    single = "card_"+uuid4().hex[:10]
    film = author_command("funnels","uploadMedia",name="scroll.mp4",kind="video",data=synthetic_clip())["asset"]
    card = draft | {"singleMessage":True, "steps":[{"id":"end","text":"Анонс","media":[film],"delaySeconds":0}]}
    from base64 import b64decode, b64encode
    # Change only the sample description, leaving the declared file type intact.
    original=b64decode(synthetic_clip())
    hevc=original.replace(b"avc1",b"hvc1")
    movie=original.index(b"moov")-4
    size=int.from_bytes(original[movie:movie+4],"big")
    track=original.index(b"trak")-4
    audio=original[track:track+int.from_bytes(original[track:track+4],"big")].replace(b"vide",b"soun")
    voiced=original[:movie]+(size+len(audio)).to_bytes(4,"big")+original[movie+4:movie+size]+audio+original[movie+size:]
    for unsupported in (hevc,voiced):
        bad=author_command("funnels","uploadMedia",name="other.mp4",kind="video",data=b64encode(unsupported).decode())["asset"]
        invalid=card | {"steps":[card["steps"][0] | {"media":[bad]}]}
        expect(422,"funnels",dict(action="save",slug=single,expectedRevision=0,draft=invalid),author)
    author_command("funnels","save",slug=single,expectedRevision=0,draft=card)
    preview = author_command("funnels","preview",slug=single)
    assert preview["valid"] and len(preview["deliveryPreview"])==1
    assert "Анонс" in preview["deliveryPreview"][0] and "?delivery=" not in str(preview)
    assert "/subscribe" not in str(preview) and "/stop" not in str(preview)
    version = author_command("funnels","publish",slug=single,expectedRevision=1)["versionId"]
    entry = author_command("funnels","entry",source=single,versionId=version)
    caption="<b>📄 Анонс</b>\n\n<i>Что внутри</i>\n• Обзор"
    rich=card | {"steps":[card["steps"][0] | {"text":caption,"format":"rich"}]}
    changed=rich | {"material":rich["material"] | {"days":7}}
    author_command("funnels","save",slug=single,expectedRevision=1,draft=changed)
    other=author_command("funnels","publish",slug=single,expectedRevision=2)["versionId"]
    def conflict(before,after):
        expect(409,"funnels",dict(action="entry",source=single,versionId=after,previousVersionId=before),author)
    conflict(version,other)
    author_command("funnels","save",slug=single,expectedRevision=2,draft=rich)
    view=author_command("funnels","preview",slug=single)
    assert view["deliveryPreview"]==["📄 Анонс\n\nЧто внутри\n• Обзор\n[Открыть материал · личная ссылка]\n[Канал Кирилла · https://t.me/sachkov_blog]"]
    new=author_command("funnels","publish",slug=single,expectedRevision=3)["versionId"]
    expect(409,"funnels",dict(action="entry",source=single,versionId=new),author)
    conflict(other,new)
    update(user+92746,"/start "+entry["start"])
    conflict(version,new)
    original_job=tick()
    assert original_job["text"]=="Анонс" and original_job["chat"]==str(user+92746)
    assert author_command("funnels","entry",source=single,versionId=new,previousVersionId=version.upper())==entry
    conflict(version,new)
    conflict(new,version)
    assert tick()["kind"]=="idle"
    trial=user+92743
    proof,token=begin("link",author)
    start(trial,token);decide(trial,proof);expect(200,"auth/telegram/complete",proof,author)
    author_command("funnels","test",slug=single,expectedRevision=3,operationId=str(uuid4()))
    job=tick()
    assert job["method"]=="sendAnimation" and job["chat"]==str(trial)
    assert job["materialUrl"]==web+"/"+route and tick()["kind"]=="idle"
    links=set()
    early,late=user+92744,user+92745
    for reader in [early,late]:
        if reader==late:
            update(reader,"/start f_"+ref)
            assert tick()["chat"]==str(reader) and tick()["text"]=="Продолжение"

        ident=int(uuid4().hex[:12],16)
        for _ in range(2):
            update(reader,"/start "+entry["start"],update_id=ident)
        assert output("docker","exec",bot,"node","dist/apps/telegram/controlled.js","previous-reserve")=="null"
        job=tick()
        assert job["method"]=="sendAnimation" and job["media"]==[film] and job["chat"]==str(reader)
        assert job["text"]==caption and job["format"]=="rich"
        link=job["materialUrl"]
        assert link.startswith(web+"/"+route+"?delivery=") and link not in links
        links.add(link)
        with build_opener(HTTPCookieProcessor(CookieJar())).open(link) as page:
            assert "Рабочий шаблон" in page.read().decode()
        assert tick()["kind"]=="idle"
        update(reader,"/subscribe")
        assert tick()["kind"]=="idle"
        if reader==early:
            update(reader,"/start "+entry["start"])
            assert tick()["method"]=="sendAnimation" and tick()["kind"]=="idle"
    print(json.dumps({"singleMessage":True,"miniCourse":True,"revision":revision,"provider":"controlled","crossDevice":True,"deduplicated":True,
                      "expiry":True,"independentAttachmentAccess":True,"availableLessonSearch":True,"mcp":True}))
finally:
    output(*role,"revoke",data=email)
