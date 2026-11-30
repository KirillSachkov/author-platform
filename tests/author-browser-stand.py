"""Exercise the author UI on a synthetic, revision-checked stand on Kirill's Mac."""
from http.cookies import SimpleCookie
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status, web

email, author = account()
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
folder = Path(".evidence") / ("author-" + revision)
folder.mkdir(parents=True, exist_ok=True)
session = output("agent-browser", "session", "id", "--scope", "worktree", "--prefix", "author-66")

def browser(*args):
    return output("agent-browser", "--namespace", "kirill-agents", "--session", session, *args)

def capture(name):
    for width, height in ((390,844),(1440,900)):
        browser("set", "viewport", str(width), str(height))
        assert json.loads(browser("eval", "document.documentElement.scrollWidth <= innerWidth", "--json"))["data"]["result"], name
        browser("screenshot", str((folder / f"{name}-{width}.png").resolve()))

def course(action, **fields):
    return expect(200, "courses", dict(action=action, **fields), author)[1]

def path_as(path, cookie, code):
    try:
        response = urlopen(Request(web+path, headers={"Cookie":cookie}), timeout=8)
    except HTTPError as error:
        response=error
    with response:
        assert response.status == code,(path,response.status,code)
        return response.read().decode()

output(*role,"grant",data=email)
try:
    course_id = course("create", title="Первый выпуск")["id"]
    root = "/courses/" + course_id
    lesson = course("addLesson",courseId=course_id,version=1,title="Запись голоса",text="Проверь уровень записи.",publish=False)["materialId"]
    updated = course("read",courseId=course_id)["course"]
    chapter = {"id":str(uuid4()), "title":"Подготовка", "lessons":updated["entries"]}
    course("save",courseId=course_id,version=updated["version"],entries=[chapter])
    course("publishProgramme",courseId=course_id,version=updated["version"]+1)
    uid=expect(200,"account",session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')",u=uid,c=course_id)
    path=root+"/lessons/"+lesson
    assert "Запись голоса" not in path_as(root,buyer,200)
    assert "Проверь уровень записи." not in path_as(path+"?preview=1",buyer,403)
    assert "Проверь уровень записи." not in path_as(path,buyer,404)
    cookies=SimpleCookie(author)
    for name,value in cookies.items():
        browser("cookies","set",name,value.value,"--url",web,"--http-only")
    browser("set","media","light")
    browser("open",web+"/author/materials")
    browser("wait","--text","Новый материал")
    capture("AdminContent")
    browser("open",web+root)
    browser("wait","--text","Черновик программы")
    capture("AuthorCourse")
    browser("click",f'a[href="{path}?edit=1"]')
    browser("wait","--text","Проверь уровень записи.")
    capture("AuthorLesson")
    browser("find","text","Добавить блок","click","--exact")
    form='form[data-block=""][data-material]'
    browser("select",form+' select[name=kind]',"interactive")
    browser("fill",form+' textarea[name=text]',"Что влияет на громкость?")
    browser("fill",form+' textarea[name=answer]',"Уровень входного сигнала.")
    browser("click",form+" button")
    browser("wait","--text","Что влияет на громкость?")
    browser("click",'a[href$="?preview=1"]')
    browser("wait","--text","Предпросмотр черновика")
    browser("find","text","Что влияет на громкость?","click","--exact")
    browser("wait","--text","Уровень входного сигнала.")
    capture("AuthorPreview")
    browser("open",web+"/author/materials/"+lesson)
    browser("wait","--text","Публикация урока")
    capture("AuthorMaterial")
    browser("click","#release-lesson button")
    browser("wait","--text","Опубликована версия")
    assert "Что влияет на громкость?" in path_as(path,buyer,200)
    print("PASS", revision, "автор создал блок, предпросмотрен черновик, прямой доступ закрыт до публикации; 390 и 1440 px")
finally:
    try:
        browser("close")
    finally:
        output(*role,"revoke",data=email)
