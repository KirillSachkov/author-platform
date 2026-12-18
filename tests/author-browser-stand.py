"""Exercise the author UI on a synthetic, revision-checked stand with a local browser."""
from argparse import ArgumentParser
import base64
import math
import struct
import zlib
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from controlled_evidence import report_passed
from cabinet_fixture import account, expect, output, revision, sql, status, web
from stand_browser import browser_command, capture_viewport, sign_in, wait_for_layout

parser = ArgumentParser()
parser.add_argument("--author-email", help="Reuse an existing synthetic author on an owner stand")
options = parser.parse_args()
if options.author_email and not options.author_email.endswith("@example.test"):
    parser.error("Use a synthetic @example.test author")
email, author = account(options.author_email)
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
folder = Path(".evidence") / ("author-" + revision)
folder.mkdir(parents=True, exist_ok=True)
browser_args = browser_command("author-66")
desktop_args = browser_command("author-66-desktop")


def browser(*args):
    return output(*browser_args, *args)


def desktop(*args):
    return output(*desktop_args, *args)


def waveform():
    width, height = 480, 128
    def chunk(kind, data):
        return struct.pack(">I",len(data))+kind+data+struct.pack(">I", zlib.crc32(kind+data))
    def pixel(x,y):
        amplitude=(0.3+0.7*abs(math.sin(x/54))) * abs(math.cos(x/5))
        return bytes((160,62,27) if x%4<2 and abs(y-height/2)<amplitude*48 else (246,244,235))
    pixels=b"".join(b"\0"+b"".join(pixel(x,y) for x in range(width)) for y in range(height))
    return base64.b64encode(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",width,height,8,2,0,0,0))+chunk(b"IDAT",zlib.compress(pixels))+chunk(b"IEND",b"")).decode()


def click_visible(selector, control=browser):
    control("wait", selector)
    wait_for_layout(control)
    control(
        "eval",
        "document.querySelector(" + json.dumps(selector)
        + ").scrollIntoView({block:'center',behavior:'instant'})",
    )
    control("click", selector)


def capture(name, selector, label):
    # Keep both viewports fixed throughout the phone recording.
    for control, width, height in ((browser, 390, 844), (desktop, 1440, 900)):
        target = f"""[...document.querySelectorAll({json.dumps(selector)})].find(el =>
          el.checkVisibility({{opacityProperty:true,visibilityProperty:true}}) &&
          (el.value ?? el.innerText).trim() === {json.dumps(label)})"""
        control("wait", "--fn", "Boolean(" + target + ")")
        control("eval", target + ".scrollIntoView({block:'center',behavior:'instant'})")
        control(
            "wait", "--fn",
            f"""(() => {{
              const el = {target};
              if (!el) return false;
              const r = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
            }})()""",
        )
        capture_viewport(control, folder / f"{name}-{width}.png", width, height)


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

if options.author_email:
    expect(200, "author", session=author)
else:
    output(*role, "grant", data=email)
try:
    course_id = course("create", title="Первый выпуск")["id"]
    root = "/courses/" + course_id
    lesson = course("addLesson",courseId=course_id,version=1,title="Запись голоса",text="Проверь уровень записи.",publish=False)["materialId"]
    def material(action, **fields):
        return expect(200, "materials", dict(action=action, materialId=lesson, **fields), author)[1]
    figure=material("upload",mime="image/png",data=waveform())["assetId"]
    svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"><rect width="10" height="20"/></svg>'
    portrait=material("upload",mime="image/svg+xml",data=base64.b64encode(('\ufeff<?xml version="1.0"?>\n'+svg).encode()).decode())["assetId"]
    file=material("upload",mime="application/octet-stream",data=base64.b64encode(b"Synthetic audio checklist").decode())["assetId"]
    pairs = {"mode":"groups","question": "Соедини сигнал с каналом",
             "choices": [{"id":"a","text":"Левый"},{"id":"b","text":"Правый"}],
             "rows": [{"id":"one","text":"Первый","answer":"a","explanation":"Левый канал."},
                      {"id":"two","text":"Второй","answer":"b","explanation":"Правый канал."}]}
    for body in [
        {"kind":"text","style":"markdown","text":"```match\n"+json.dumps(pairs,ensure_ascii=False)+"\n```"},
        {"kind":"text","style":"markdown","text":"```match\n"+json.dumps({**pairs,"mode":"pairs"},ensure_ascii=False)+"\n```"},
        {"kind":"text","style":"formatted","text":"**Подготовка к записи**\n\n- Установи микрофон\n- Проверь уровень входного сигнала"},
        {"kind":"image","text":"Форма звуковой волны","assetId":figure,"portraitAssetId":portrait},
        {"kind":"diagram","text":"Микрофон → Звуковая карта → Запись"},
        {"kind":"file","text":"Памятка перед записью.txt","assetId":file}]:
        material("append", body=body)
    updated = course("read",courseId=course_id)["course"]
    chapter = {"id":str(uuid4()), "title":"Подготовка", "lessons":updated["entries"]}
    course("save",courseId=course_id,version=updated["version"],entries=[chapter])
    course("publishProgramme",courseId=course_id,version=updated["version"]+1)
    uid=expect(200,"account",session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')",u=uid,c=course_id)
    path=root+"/lessons/"+lesson
    editor="/author"+path
    assert "Запись голоса" not in path_as(root,buyer,200)
    assert "Проверь уровень записи." not in path_as(path+"?preview=1",buyer,403)
    assert "Проверь уровень записи." not in path_as(path,buyer,404)
    for command, control, width, height in (
        (browser_args, browser, 390, 844), (desktop_args, desktop, 1440, 900)
    ):
        sign_in(command, web, author)
        control("set", "media", "light")
        control("set", "viewport", str(width), str(height))
    for control in (browser, desktop):
        control("open", web + "/author/materials")
        click_visible('a[href="#create"]', control)
    capture("AdminContent", "#create form[data-create] h2", "Новый материал")
    browser("record","start",str((folder/"author-journey.webm").resolve()))
    browser("open",web+"/author"+root)
    browser("wait","--text","Программа")
    browser("fill","#rename-programme textarea","Первый выпуск · практика")
    click_visible("#rename-programme [data-when-dirty]")
    browser("wait","--fn","document.querySelector('h1')?.textContent === 'Первый выпуск · практика'")
    assert "Первый выпуск · практика" not in path_as(root,buyer,200)
    desktop("open", web + "/author" + root)
    capture("AuthorCourse", "#rename-programme textarea", "Первый выпуск · практика")
    for control in (browser, desktop):
        click_visible(f'a[href="{editor}"]', control)
    browser("wait","--text","Проверь уровень записи.")
    browser("fill","form[data-rename] input","Запись голоса в студии")
    click_visible("form[data-rename] [data-when-dirty]")
    browser("wait","--fn","document.querySelector('h1')?.textContent === 'Запись голоса в студии'")
    picture = next(b for b in material("read")["draft"]["blocks"] if b["body"]["kind"] == "image")
    edit_picture = "form[data-block='" + picture["id"] + "'][data-version]"
    click_visible("button[data-toggle='edit-" + picture["id"] + "']")
    replacement = folder / "replacement.svg"
    replacement.write_text('<?xml version="1.0" encoding="UTF-8"?>\n'+svg)
    browser("upload", edit_picture+" input[name=file]", str(replacement.resolve()))
    click_visible(edit_picture+" button")
    browser("wait","--fn","document.querySelector("+json.dumps(edit_picture)+").dataset.asset !== "+json.dumps(figure))
    saved = next(b["body"] for b in material("read")["draft"]["blocks"] if b["id"] == picture["id"])
    assert saved["assetId"] != figure and saved["portraitAssetId"] == portrait
    desktop("reload")
    capture("AuthorLesson", "#material-title", "Запись голоса в студии")
    click_visible('[data-toggle="new-block"]')
    form='form[data-block=""][data-material]'
    browser("select",form+' select[name=kind]',"interactive")
    browser("fill",form+' textarea[name=text]',"Что влияет на громкость?")
    browser("fill",form+' textarea[name=answer]',"Уровень входного сигнала.")
    click_visible(form+" button")
    browser("wait","--fn","Array.from(document.querySelectorAll('article .edc summary')).some(el => el.textContent === 'Что влияет на громкость?')")
    preview = editor + "?preview=1"
    switch = f'nav a[href="{preview}"]'
    for control in (browser, desktop):
        control("wait", switch)
        wait_for_layout(control)
        control("focus", switch)
        control("press", "Enter")
        control("wait", "--url", web + preview)
        control("wait", "--text", "Предпросмотр черновика")
        control("wait", "article.lpad")
        assert control("get", "count", "#programme-sheet") == "1"
        assert control("get", "attr", ".lbar a[data-back]", "href") == "/author" + root + "?preview=1"
    click_visible("main section[id] > details > summary")
    browser("wait", "main section[id] > details[open] > p")
    assert browser("get","text","main section[id] > details[open] > p") == "Уровень входного сигнала."
    unique = '[data-lesson-match="pairs"]'
    first = unique+" fieldset:first-of-type"
    second = unique+" fieldset:last-of-type"
    click_visible(first+' input[value="0"]')
    assert browser("get","count",second+' input[value="0"]:disabled') == "1"
    click_visible(first+' input[value="1"]')
    assert browser("get","count",second+' input[value="0"]:enabled') == "1"
    click_visible(first+" [data-clear-match]")
    assert browser("get","count",second+' input:disabled') == "0"
    pair = '[data-lesson-match="groups"]'
    first = pair+" fieldset:first-of-type"
    second = pair+" fieldset:last-of-type"
    click_visible(first+" input[data-expected=false]")
    assert browser("get","count",pair+" button:disabled") == "1"
    click_visible(second+" input[data-expected=true]")
    assert browser("get","count",pair+" [data-explanation]:not([hidden])") == "0"
    click_visible(pair+" button")
    assert browser("get","text",pair+" [aria-live]") == "Верных пар: 1 из 2."
    click_visible(first+" input[data-expected=true]")
    assert browser("get","count",pair+" [data-explanation]:not([hidden])") == "0"
    click_visible(pair+" button")
    assert browser("get","text",pair+" [aria-live]") == "Верных пар: 2 из 2."
    capture("AuthorPreview", "article.lpad summary", "Что влияет на громкость?")
    for control in (browser, desktop):
        click_visible(f'.abar a[href="{editor}"]', control)
        control("wait", "--url", web + editor)
        control("wait", "form[data-rename]")
        control(
            "wait", "--fn",
            """Array.from(document.querySelectorAll('article .edc summary')).some(el =>
              el.checkVisibility() && el.innerText === 'Что влияет на громкость?')""",
        )
        control("open", web + "/author/materials/" + lesson)
    capture("AuthorMaterial", "section h2", "Публикация урока")
    click_visible('button[form="release-lesson"]')
    browser("wait","--text","Опубликована версия")
    browser("record","stop")
    learner=path_as(path,buyer,200)
    for label in ("Что влияет на громкость?","<strong>Подготовка к записи</strong>","Форма звуковой волны","Микрофон → Звуковая карта → Запись","Памятка перед записью.txt"):
        assert label in learner
    expect(200,"lessons/"+lesson+"/progress",{"completed":True},buyer)
    current=course("read",courseId=course_id)["course"]
    course("save",courseId=course_id,version=current["version"],entries=chapter["lessons"])
    course("publishProgramme",courseId=course_id,version=current["version"]+1)
    assert expect(200,"courses/"+course_id,session=buyer)[1]["progress"]["done"]==1
    material("append",body={"kind":"video","text":"Демонстрация записи"})
    for control in (browser, desktop):
        control("open", web + editor)
        control("wait", "[data-video] h2 span")
        assert control("get", "text", "[data-video] h2 span").strip() == "· Демонстрация записи"
        control("open", web + preview)
        control("wait", '.video-block[aria-label="Демонстрация записи"] button[data-draft-player]')
    assert "Демонстрация записи" not in path_as(path,buyer,200)
    print("PASS", revision, "автор создал блок, предпросмотрен черновик, прямой доступ закрыт до публикации; 390 и 1440 px")
finally:
    try:
        try:
            browser("close")
        finally:
            desktop("close")
    finally:
        if not options.author_email:
            output(*role, "revoke", data=email)

if not options.author_email and status["telegramMode"] == "controlled":
    report_passed(
        66, "course-author.json",
        [
            "Ученик не получил закрытый черновик по прямой ссылке и в предпросмотре.",
            "Автор добавил блок, проверил урок и выпустил новую редакцию. Ученик увидел её и сохранил отметку после изменения программы.",
            "На ширинах 390 и 1440 автор перешёл в предпросмотр и вернулся к правке с тем же вопросом. Размеры десяти PNG проверены.",
            "Последний видеоблок доступен автору в редакторе и предпросмотре, для ученика он закрыт.",
        ],
        channel="browser",
    )
