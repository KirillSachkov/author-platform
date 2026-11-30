"""Shared author draft, ordered publication, entitlement changes and optional browser proof."""
import json
import os
import subprocess
import sys
from datetime import date
from http.cookies import SimpleCookie
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web

author_email, author = account()
_, member = account()
_, visitor = account()
role = ["docker", "exec", "-i", status["project"]+"-api-1", "node","dist/apps/server/author.js"]
endpoint = "courses/club/guides"
browser_enabled = "--browser" in sys.argv
proof = Path(".evidence")/("club-"+revision)
proof.mkdir(parents=True,exist_ok=True)

def operate(action, **fields):
    return expect(200,endpoint,dict(action=action,**fields),author)[1]

def course(action, **fields):
    return expect(200,"courses",dict(action=action,**fields),author)[1]

def views(who):
    return expect(200,endpoint,session=who)[1]["guides"]

def capture(browser, name):
    for w,h in ((390,844),(1280,900)):
        browser("set","viewport",str(w),str(h))
        assert json.loads(browser("eval","document.documentElement.scrollWidth <= innerWidth","--json"))["data"]["result"]
        browser("screenshot",str((proof/f"{name}-{w}.png").resolve()))

def browser_proof(coll,nav,manual):
    session=output("agent-browser","session","id","--scope","worktree","--prefix","club-72")
    output("agent-worktree","own","--browser","kirill-agents/"+session)
    def browser(*args):
        return output("agent-browser","--namespace","kirill-agents","--session",session,*args)
    def login(cookie):
        for name,value in SimpleCookie(cookie).items():
            browser("cookies","set",name,value.value,"--url",web,"--http-only")
    try:
        login(author)
        browser("set","media","light")
        for name,doc in (("AuthorCollection",coll),("AuthorNavigation",nav)):
            browser("open",web+"/club?edit="+doc["id"])
            browser("wait","[data-sections] fieldset")
            capture(browser,name)
            if name=="AuthorCollection":
                browser("click","[data-add-section]")
                browser("fill","fieldset:last-child input","Дополнительная практика")
                browser("click",".guide-actions button:first-child")
                browser("wait","--text","Черновик сохранён")
                assert next(g for g in operate("list")["guides"] if g["id"]==doc["id"])["draft"]["sections"][-1]["title"]=="Дополнительная практика"
        login(member)
        browser("open",web+"/")
        browser("wait","--text",coll["draft"]["title"])
        capture(browser,"ClubHome")
        browser("click",f'#guide-{coll["id"]} a[href*="{manual}"]')
        browser("wait","--text","Вернуться в подборку или навигатор")
        browser("click",f'a[href="/club#guide-{coll["id"]}"]')
        browser("wait",f'#guide-{coll["id"]}')
    finally:
        browser("close")

def verify(directory):
    env={**os.environ,"XDG_CONFIG_HOME":directory}
    fingerprint=output("env","XDG_CONFIG_HOME="+directory,"./author-mcp","setup",status["project"])
    expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
    client=subprocess.Popen(["node","dist/tests/mcp-sdk-client.js"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,env=env)
    def mcp(action,**fields):
        client.stdin.write("club "+json.dumps(dict(action=action,**fields))+"\n");client.stdin.flush()
        result=json.loads(client.stdout.readline())
        assert not result.get("isError"),result["content"]
        return result["structuredContent"]
    try:
        cid=course("create",title="Практикум звукозаписи")["id"]
        mid=course("addLesson",courseId=cid,version=1,title="Постановка микрофона",text="Запиши короткий отрывок.",publish=True)["materialId"]
        course("publishProgramme",courseId=cid,version=2)
        second=course("create",title="Ясная речь в записи")["id"]
        draft_second=course("save",courseId=second,version=1,entries=[{"id":str(uuid4()),"materialId":mid}])
        course("publishProgramme",courseId=second,version=draft_second["version"])
        def standalone(title):
            record=expect(200,"materials",dict(action="create",title=title),author)[1]["draft"]
            edition=expect(200,"materials",dict(action="read",materialId=record["id"]),author)[1]["publication"]
            course("publishLessons",lessons=[{"materialId":record["id"],"version":edition["version"]}])
            return record["id"]
        manual=standalone("Памятка перед записью")
        private=standalone("Закрытая консультация")
        user=expect(200,"account",session=member)[1]["accountId"]
        purchase=str(uuid4())
        sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES (:'p',:'u','club','00000000-0000-4000-8000-000000000040',now()+interval '1 month')",p=purchase,u=user)
        mcp("include",items=[{"kind":"course","id":cid},{"kind":"course","id":second},{"kind":"material","id":manual}])
        mcp("categorize",ids=[manual],category="Звук")
        assert next(i for i in expect(200,"courses/club",session=member)[1]["items"] if i["id"]==manual)["category"]=="Звук"
        expect(403,endpoint,{"action":"list"},member)
        coll=operate("create",kind="collection",title="Чистый звук с первой записи")
        steps=[{"kind":"material","id":m} for m in (mid,manual,private)]
        draft={"title":coll["draft"]["title"],"sections":[{"title":"Перед записью","steps":steps}]}
        saved=mcp("save",id=coll["id"],version=coll["version"],draft=draft)
        assert all(g["id"]!=coll["id"] for g in views(member)) and not views(visitor)
        first=operate("publish",id=coll["id"],version=saved["version"])
        first_reader=next(g for g in views(member) if g["id"]==first["id"])
        assert [x["id"] for x in first_reader["sections"][0]["steps"]]==[mid,manual]
        expect(409,endpoint,dict(action="publish",id=coll["id"],version=saved["version"]),author)
        draft["sections"][0]["steps"]=list(reversed(steps))
        revised=operate("save",id=coll["id"],version=first["version"],draft=draft)
        assert first_reader in views(member)
        coll=mcp("publish",id=coll["id"],version=revised["version"])
        nav=mcp("create",kind="navigation",title="Первые шаги в клубе")
        nav=operate("save",id=nav["id"],version=nav["version"],draft={"title":nav["draft"]["title"],"sections":[{"title":"С чего начать","steps":[{"kind":"collection","id":coll["id"]},{"kind":"course","id":cid}]}]})
        nav=mcp("publish",id=nav["id"],version=nav["version"])
        course_nav=mcp("create",kind="navigation",title="Практика курса",scope=cid)
        course_nav=mcp("save",id=course_nav["id"],version=course_nav["version"],draft={"title":"Маршрут практики","sections":[{"title":"Упражнения","steps":[{"kind":"material","id":mid},{"kind":"material","id":private}]}]})
        mcp("publish",id=course_nav["id"],version=course_nav["version"])
        scoped=expect(200,endpoint+"?course="+cid,session=member)[1]["guides"]
        for course_id in (cid, second):
            expect(200,f"courses/{course_id}/lessons/{mid}",session=member)
        scoped_steps=scoped[0]["sections"][0]["steps"]
        assert [s["id"] for s in scoped_steps]==[mid]
        assert scoped_steps[0]["route"] == f"/courses/{cid}/lessons/{mid}", scoped_steps[0]["route"]
        assert not expect(200,endpoint+"?course="+cid,session=visitor)[1]["guides"]
        result=views(member)
        assert [x["id"] for x in next(g for g in result if g["id"]==coll["id"])["sections"][0]["steps"]]==[manual,mid]
        assert private not in json.dumps(result) and not views(visitor)
        if browser_enabled:browser_proof(coll,nav,manual)
        sql("UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'p'",p=purchase)
        assert not views(member)
        expect(403,"lessons/"+manual,session=member)
        return ["mixed_materials_in_order","unpublished_draft_isolated","shared_mcp_browser_version","filtered_targets_and_collections","shared_lesson_keeps_course_scope","expiry"]
    finally:
        client.stdin.close()
        assert client.wait(timeout=15)==0

output(*role,"grant",data=author_email)
try:
    with TemporaryDirectory() as directory:
        checks=verify(directory)
    (proof/"report.json").write_text(json.dumps({"revision":revision,"checks":checks,"browser":browser_enabled},indent=2))
    registry=Path(".evidence/feature-checks/72.json")
    registry.parent.mkdir(parents=True,exist_ok=True)
    data=json.loads(registry.read_text()) if registry.exists() else {"evidence":[]}
    entry={"revision":revision,"date":date.today().isoformat(),"provider":"controlled","result":"passed","reference":str((proof/"report.json").relative_to(".evidence")),"actual":"PostgreSQL, Mailpit и MCP SDK. Проверены порядок, черновик, публикация, категории, закрытые цели, навигация курса и клуба, истёкшее членство."}
    if browser_enabled:entry["actual"]+=" Браузер 390 и 1280 px, переход из материала обратно в подборку."
    if entry not in data["evidence"]:data["evidence"].append(entry)
    registry.write_text(json.dumps(data,ensure_ascii=False,indent=2))
    print(json.dumps({"revision":revision,"checks":checks,"browser":browser_enabled},ensure_ascii=False))
finally:
    output(*role,"revoke",data=author_email)
