"""Shared author draft, ordered publication, entitlement changes and optional browser proof."""
import json
import os
import subprocess
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from urllib.error import HTTPError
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
    backgrounds = set()
    for theme in ("light", "dark"):
        browser("set", "media", theme)
        for width, height in ((360, 800), (390, 844), (768, 1024), (1440, 1000)):
            browser("set", "viewport", str(width), str(height))
            info = json.loads(browser("eval", """({
                fits: document.documentElement.scrollWidth <= innerWidth,
                background: getComputedStyle(document.documentElement).backgroundColor
            })""", "--json"))["data"]["result"]
            assert info["fits"], (name, width, theme)
            backgrounds.add(info["background"])
            if width in (390, 1440):
                browser("screenshot", str((proof / f"{name}-{width}-{theme}.png").resolve()))
    assert len(backgrounds) == 2, name

def browser_proof(coll, nav, manual, course_nav, course_id, shared, next_lesson):
    session=output("agent-browser","session","id","--scope","worktree","--prefix","club-72")
    output("agent-worktree","own","--browser","kirill-agents/"+session)
    def browser(*args):
        return output("agent-browser","--namespace","kirill-agents","--session",session,*args)
    def login(cookie):
        for name,value in SimpleCookie(cookie).items():
            browser("cookies","set",name,value.value,"--url",web,"--http-only")
    def click_visible(selector):
        browser("eval", f"document.querySelector({json.dumps(selector)}).scrollIntoView({{block: 'center'}})")
        browser("click", selector)
    try:
        login(author)
        for name,doc in (("AuthorCollection",coll),("AuthorNavigation",nav)):
            browser("open",web+"/author/guides/"+doc["id"])
            browser("wait","[data-sections] .card")
            capture(browser,name)
            if name=="AuthorCollection":
                browser("set", "viewport", "390", "844")
                browser("set", "media", "light")
                click_visible("[data-add-section]")
                section = "Дополнительная практика"
                browser("fill", "fieldset:last-of-type .bare", section)
                browser("focus", '[data-edit-mode="preview"]')
                browser("press", "Enter")
                browser("wait", "[data-preview-panel]:not([hidden])")
                assert section in browser("get", "text", "[data-preview-panel]")
                browser("click", '[data-edit-mode="edit"]')
                save = "[data-save]"
                browser("network", "route", "**/api/v1/" + endpoint, "--abort")
                try:
                    click_visible(save)
                    browser("wait", "--fn", "document.querySelector('[data-editor-status]').textContent.length > 0")
                    assert "Черновик сохранён" not in browser("get", "text", "[data-editor-status]")
                finally:
                    browser("network", "unroute", "**/api/v1/" + endpoint)
                browser("network", "route", "**/api/v1/" + endpoint, "--body", '{"version": 4}')
                try:
                    click_visible(save)
                    browser("wait", "--text", "Некорректный ответ редактора.")
                finally:
                    browser("network", "unroute", "**/api/v1/" + endpoint)
                browser("eval", """(() => {
                    const fetchGuide = window.fetch;
                    window.fetch = (...args) => new Promise(resolve => {
                        window.releaseGuideRequest = resolve;
                    }).then(() => fetchGuide(...args));
                })()""")
                click_visible(save)
                browser("wait", "form[aria-busy=true]")
                browser("eval", "window.releaseGuideRequest()")
                browser("wait", "--text", "Черновик сохранён")
                updated = next(g for g in operate("list")["guides"] if g["id"] == doc["id"])
                assert updated["draft"]["sections"][-1]["title"] == section
        login(member)
        collection = "/club/collections/" + coll["id"]
        browser("open",web+"/courses/library")
        browser("wait","--text",coll["draft"]["title"])
        click_visible(f'a[href="{collection}"]')
        browser("wait",".set-page")
        capture(browser,"ClubHome")
        click_visible(f'.set-page a[href*="{manual}"]')
        browser("wait",f'a[href="{collection}"]')
        click_visible(f'a[href="{collection}"]')
        browser("wait",".set-page")
        root = f"/courses/{course_id}"
        navigator = root + "/navigation"
        browser("open", web + navigator)
        browser("wait", ".nsec")
        capture(browser, "CourseNavigation")
        click_visible(f'.nsec a[href*="{shared}"]')
        browser("wait", ".lpad h1")
        assert browser("get", "url").startswith(web + root + "/lessons/" + shared + "?")
        assert urlsplit(browser("get", "attr", ".acts:not(.end) .go", "href")).path == root + "/lessons/" + next_lesson
        capture(browser, "ScopedLesson")
        click_visible(f'a[data-return][href="{navigator}"]')
        browser("wait", ".nsec")
        assert browser("get", "url") == web + navigator
    finally:
        browser("close")

def check_resources(mcp):
    path = "courses/resources"
    def feed(session):
        return expect(200, path, session=session)[1]["resources"]
    draft = dict(title="Редактор света", url="https://example.test/lamp",
                 type="Сайт", topics=["Инструменты автора", "Дизайн"],
                 description="Собрать схему света", tip="Проверь свет.")
    def direct(route, session):
        try:
            with urlopen(Request(web+route, headers={"Cookie":session}), timeout=10) as response:
                return response.status,urlsplit(response.geturl()).path
        except HTTPError as err:
            return err.code,route
    assert direct("/author/resources", member)[0] == 403
    assert direct("/author/resources", author) == (200,"/author/resources")
    assert direct("/courses/resources", visitor)[1] != "/courses/resources"
    assert direct("/courses/resources", member) == (200,"/courses/resources")
    expect(401, path)
    expect(403, path, session=visitor)
    expect(403, path, {"action":"resources"}, member)
    expect(403, path, dict(action="saveResource",draft=draft), member)
    first = mcp("saveResource", draft=draft)
    key = first["id"]
    def read():
        return next((r for r in feed(member) if r["id"] == key), None)
    assert read() is None
    mark = dict(id=key, saved=True)
    expect(404, path, mark, member)
    published = mcp("publishResource", id=key, version=first["version"])
    assert read() == dict(draft, id=key, saved=False)
    expect(200, path, mark, member)
    assert read()["saved"] and not next(r for r in feed(author) if r["id"] == key)["saved"]
    current = dict(id=key,version=published["version"])
    updated = expect(200, path, dict(action="saveResource", current=current,
                     draft=dict(draft,tip="Только в черновике")),author)[1]
    assert updated in mcp("resources")["resources"] and read()["tip"] == draft["tip"]
    expect(409, path, dict(action="publishResource", **current), author)
    expect(403, path, dict(action="hideResource",id=key,version=updated["version"]),member)
    mcp("hideResource", id=key, version=updated["version"])
    assert read() is None
    mcp("publishResource", id=key, version=updated["version"]+1)
    assert read()["saved"] and read()["tip"] == "Только в черновике"
    expect(200, path, dict(id=key,saved=False),member)
    assert not read()["saved"]

def resource_placements(mcp, closed, course_id):
    example = "Составь план.\n" * 400 + "Итог"
    card = dict(title="План", type="Шаблон", topics=["Обучение"],
                example=example, description="Начало работы")
    created = mcp("saveResource", draft=card)
    key = created["id"]
    anchor = dict(kind="resource", resourceId=key, text="Сначала заполни")
    mid = mcp("create", tool="material_draft", title="Первые шаги")["id"]
    def change(action, **fields):
        return mcp(action, tool="material_draft", materialId=mid, **fields)
    def publish(code, **fields):
        edition = change("read")["publication"]
        lesson = dict(materialId=mid, version=edition["version"], **fields)
        return expect(code, "courses", dict(action="publishLessons", lessons=[lesson]), author)[1]
    def guest():
        return expect(200, "lessons/"+mid)[1]
    expect(404, "materials", dict(action="append", materialId=mid, body=anchor), author)
    public = mcp("publishResource", id=key, version=created["version"])
    expect(404, "materials", dict(action="append", materialId=mid, body=anchor,
                                  afterVideoId=str(uuid4())), author)
    first = change("append", body=anchor)["draft"]["blocks"][0]
    publish(200)
    expect(401, "lessons/"+mid)
    expect(403, "lessons/"+mid, session=visitor)
    open_to_all = dict(open=True, expectedGeneration=change("read")["publication"]["generation"])
    assert publish(409, visibility=open_to_all)["error"] == "confirm_public_resources"
    expect(401, "lessons/"+mid)
    publish(200, visibility=open_to_all, showResourcesToGuests=True)
    assert guest()["resources"] == [dict(card, id=key)]
    expect(404, f"courses/{course_id}/lessons/{mid}")
    expect(401, "courses/resources")
    expect(401, "lessons/"+closed)
    expect(404, "lessons/"+mid+"/resources/"+key)
    next_card = dict(card, example="Новый план")
    edited = mcp("saveResource", current=dict(id=key, version=public["version"]), draft=next_card)
    assert guest()["resources"] == [dict(card, id=key)]
    updated = mcp("publishResource", id=key, version=edited["version"])
    assert guest()["resources"] == [dict(next_card, id=key)]
    # Only existing link-only templates may be edited without adding an example.
    expect(409, "courses/resources", dict(action="saveResource",
           current=dict(id=key,version=updated["version"]),
           draft=dict(title="План", type="Шаблон", topics=["Обучение"],
                      url="https://example.test/plan", description="Без примера")), author)
    change("removeResource", blockId=first["id"], version=first["version"])
    assert guest()["material"]["blocks"] == [first]
    mcp("hideResource", id=key, version=updated["version"])
    assert not guest()["material"]["blocks"] and not guest().get("resources")
    mcp("publishResource", id=key, version=updated["version"]+1)
    publish(200)
    assert not guest()["material"]["blocks"] and not guest().get("resources")

def verify(directory):
    env={**os.environ,"XDG_CONFIG_HOME":directory}
    fingerprint=output("env","XDG_CONFIG_HOME="+directory,"./author-mcp","setup",status["project"])
    expect(200,"delegation/connect",{"fingerprint":fingerprint},author)
    client=subprocess.Popen(["node","dist/tests/mcp-sdk-client.js"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,env=env)
    def mcp(action,tool="club",**fields):
        client.stdin.write(tool+" "+json.dumps(dict(action=action,**fields))+"\n");client.stdin.flush()
        result=json.loads(client.stdout.readline())
        assert not result.get("isError"),result["content"]
        return result["structuredContent"]
    try:
        cid=course("create",title="Практикум звукозаписи")["id"]
        mid=course("addLesson",courseId=cid,version=1,title="Постановка микрофона",text="Запиши короткий отрывок.",publish=True)["materialId"]
        next_lesson=course("addLesson",courseId=cid,version=2,title="Уровень записи",text="Проверь уровень на громком отрывке.",publish=True)["materialId"]
        course("publishProgramme",courseId=cid,version=3)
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
        check_resources(mcp)
        resource_placements(mcp, private, cid)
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
        if browser_enabled:browser_proof(coll, nav, manual, course_nav, cid, mid, next_lesson)
        sql("UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'p'",p=purchase)
        assert not views(member)
        expect(403,"courses/resources",session=member)
        expect(403,"lessons/"+manual,session=member)
        return ["resource_lifecycle_and_bookmarks","mixed_materials_in_order","unpublished_draft_isolated","shared_mcp_browser_version","filtered_targets_and_collections","shared_lesson_keeps_course_scope","expiry"]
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
    entry={"revision":revision,"date":date.today().isoformat(),"provider":"controlled","result":"passed","reference":str((proof/"report.json").relative_to(".evidence")),"actual":"PostgreSQL, Mailpit и MCP SDK. Проверены порядок, черновик, публикация, категории, закрытые цели и истёкшее членство. Общий урок открывается в курсе исходного навигатора."}
    if browser_enabled:entry["actual"]+=" Браузер 360, 390, 768 и 1440 px, светлая и тёмная темы, предпросмотр с клавиатуры, сбой и задержка сохранения, переход к следующему уроку и возврат в подборку и навигатор."
    if entry not in data["evidence"]:data["evidence"].append(entry)
    registry.write_text(json.dumps(data,ensure_ascii=False,indent=2))
    print(json.dumps({"revision":revision,"checks":checks,"browser":browser_enabled},ensure_ascii=False))
finally:
    output(*role,"revoke",data=author_email)
