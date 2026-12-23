"""Independent structure, selected lesson revisions and actual grants on the owned stand."""
from datetime import date
import json
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4
from identity_fixture import account, expect, output, revision, sql, status, web


def page(path, cookie=None, code=200):
    try:
        response = urlopen(Request(web + path, headers={"Cookie": cookie} if cookie else {}))
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (path, response.status, code)
        return response.read().decode()


page("/courses")
email, author = account()
_, buyer = account()


def role(action):
    output("docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js",action,data=email)


def command(action, code=200, **fields):
    return expect(code, "courses", {"action": action, **fields}, author)[1]


def material(action, **fields):
    return expect(200, "materials", {"action": action, **fields}, author)[1]


def check():
    a, b = [command("create", title=t)["id"] for t in ("Курс орбит", "Курс траекторий")]
    common, other, hidden = [material("create", title=t)["id"] for t in ("Общий урок", "Независимый урок", "Скрытый черновик")]
    asset = material("upload", materialId=common, mime="application/octet-stream", data="YWJj")["assetId"]
    material("append",materialId=common,body={"kind":"file","text":"Тетрадь","assetId":asset})
    block = material("append",materialId=common,body={"kind":"text","style":"heading","text":"Первая редакция"})["draft"]["blocks"][-1]
    listed=command("list")["courses"]
    assert {a,b} <= {c["id"] for c in listed}
    side=command("create",title="Отдельная программа")["id"]
    new=command("addLesson",courseId=side,version=1,title="Новый урок",text="Старт",publish=False)
    assert "Старт" in page(new["route"],author)
    draft_route=f"/courses/{side}/lessons/{new['materialId']}"
    for mode in ("edit", "preview"):
        preview=page(draft_route+"?"+mode+"=1",author)
        assert "Старт" in preview and ("Режим автора" if mode=="preview" else "Правка") in preview
        assert ("Сохранить блок" in preview)==(mode=="edit")
        page(draft_route+"?"+mode+"=1",buyer,403)
    assert "/author"+draft_route in page("/author/courses/"+side,author)
    assert "/author"+draft_route+"?preview=1" in page("/author/courses/"+side+"?preview=1",author)
    page(draft_route,buyer,404)

    framed=command("create",title="Программа с модулем")
    module={"id":str(uuid4()),"title":"Первый модуль","lessons":[]}
    framed=command("save",courseId=framed["id"],version=framed["version"],entries=[module])
    inside=command("addLesson",courseId=framed["id"],version=framed["version"],title="Внутри модуля",text="",publish=False,moduleId=module["id"])
    outline=command("read",courseId=framed["id"])["course"]
    assert [l["materialId"] for l in outline["entries"][0]["lessons"]]==[inside["materialId"]]
    command("addLesson",409,courseId=framed["id"],version=outline["version"],title="В удалённый модуль",text="",publish=False,moduleId=str(uuid4()))
    assert command("read",courseId=framed["id"])["course"]["entries"]==outline["entries"]
    covered=command("cover",courseId=framed["id"],version=outline["version"],cover="light")
    assert covered["cover"]=="light"
    command("cover",409,courseId=framed["id"],version=outline["version"],cover="free")

    # A chosen cover waits for the publication of its programme, like the title.
    _, reader = account()
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'uid',:'cid')",
        uid=expect(200,"account",session=reader)[1]["accountId"],cid=framed["id"])
    def shown():
        listed=[c["cover"] for c in expect(200,"courses/cabinet",session=reader)[1]["courses"] if c["id"]==framed["id"]]
        assert listed==[expect(200,"courses/"+framed["id"],session=reader)[1]["cover"]]
        return listed[0]
    def pending(changes):
        assert changes+" · черновик" in page("/author/courses/"+framed["id"],author)
    first=command("publishProgramme",courseId=framed["id"],version=covered["version"])
    assert first["cover"]==shown()=="light"
    pending("1 изменение")  # the unreleased lesson
    chosen=command("cover",courseId=framed["id"],version=first["version"],cover="free")
    assert chosen["cover"]=="free" and shown()=="light"
    draft=command("read",courseId=framed["id"])["course"]
    assert draft["cover"]=="free" and draft["coverChanged"]
    pending("2 изменения")
    assert command("save",courseId=framed["id"],version=chosen["version"],entries=draft["entries"])["cover"]=="free"
    returned=command("cover",courseId=framed["id"],version=chosen["version"]+1,cover="light")
    assert not command("read",courseId=framed["id"])["course"]["coverChanged"]
    pending("1 изменение")
    chosen=command("cover",courseId=framed["id"],version=returned["version"],cover="sound")
    covered=command("publishProgramme",courseId=framed["id"],version=chosen["version"])
    assert covered["cover"]==shown()=="sound"
    assert not command("read",courseId=framed["id"])["course"]["coverChanged"]
    assert not command("read",courseId=framed["id"])["course"]["renamed"]
    command("rename",courseId=framed["id"],version=covered["version"],title="Новое имя программы")
    assert command("read",courseId=framed["id"])["course"]["renamed"]
    assert "всё опубликовано" not in page("/author/courses/"+framed["id"],author)
    expect(403,"courses",{"action":"cover","courseId":framed["id"],"version":covered["version"],"cover":"free"},buyer)

    # The overview, the content and the editor agree on what readers do not see yet.
    title="!Статус выпуска"
    stated=command("create",title=title)
    def told(badge,attention):
        row=re.search(r'href="/author/courses/'+stated["id"]+r'">.*?</a>',page("/author/materials",author))[0]
        assert 'badge '+badge in row, row
        if attention:
            assert attention in page("/author",author), attention
        assert ("всё опубликовано" in page("/author/courses/"+stated["id"],author)) == (attention is None)
    told('draft">Черновик',f"Курс «{title}» не опубликован")
    def publish():
        current=command("read",courseId=stated["id"])["course"]
        command("publishProgramme",courseId=stated["id"],version=current["version"])
        told('ok">Опубликован',None)
    publish()
    for action,fields,attention in (
        ("rename",{"title":"!Новое имя выпуска"},"Название"),
        ("cover",{"cover":"free"},"Обложка"),
        ("save",{"entries":[{"id":str(uuid4()),"title":"Модуль","lessons":[]}]},"Структура"),
    ):
        current=command("read",courseId=stated["id"])["course"]
        if action=="cover" and current["cover"]=="free":
            fields={"cover":"light"}
        command(action,courseId=stated["id"],version=current["version"],**fields)
        title=fields.get("title",title)
        told('draft">Есть изменения',f'Изменения в курсе «{title}»</span><span class="rts">{attention}<')
        publish()

    command("addLesson",409,courseId=side,version=1,title="Лишний",text="",publish=True)
    assert not material("search",query="Лишний")["matches"]
    target=command("addLesson",courseId=side,version=2,title="Выпущен сразу",text="Самостоятельный текст",publish=True)["materialId"]
    command("publishProgramme",courseId=side,version=3)
    reference="/lessons/"+target
    page(reference,code=401)
    command("publishLessons",lessons=[{"materialId":target,"version":1,"visibility":{"open":True,"expectedGeneration":1}}])
    assert "Самостоятельный текст" in page(reference)
    material("append",materialId=common,body={"kind":"reference","text":"К другому курсу","target":target})
    material("append",materialId=common,body={"kind":"reference","text":"Закрытая ссылка","target":other})
    positions = [{"id":str(uuid4()),"materialId":mid} for mid in (common,other,hidden)]
    positions[0]["materialId"]=common.upper()
    module = {"id":str(uuid4()),"title":"Модуль","lessons":positions[1:]}
    for cid in (a,b):
        row=command("save",courseId=cid,version=1,entries=[positions[0],module])
        page("/courses/"+cid,code=404)
        command("publishProgramme",courseId=cid,version=row["version"])
        assert "Скрытый черновик" in page("/author/courses/"+cid,author)
        assert "Общий урок" not in page("/courses/"+cid,code=401)
    command("save",409,courseId=a,version=1,entries=[])
    facts=material("read",materialId=common)
    assert {u["route"] for u in facts["courses"]}=={"/courses/"+a,"/courses/"+b}
    version=facts["publication"]["version"]
    selected=[{"materialId":common,"version":version},{"materialId":other,"version":1}]
    command("publishLessons",409,lessons=[selected[0],{**selected[1],"version":100}])
    assert "Общий урок" not in page("/courses/"+a,code=401)
    command("publishLessons",lessons=selected)
    route="/courses/"+a+"/lessons/"+common
    file="/api/v1"+route+"/assets/"+asset
    for cid in (a,b):
        public=page("/courses/"+cid,buyer,403)
        assert all(title not in public for title in ("Общий урок", "Независимый урок", "Скрытый черновик", "Модуль"))
    page(route,code=401)
    page(route,buyer,403)
    for size in ("","?w=800","?w=801"):
        page(file+size,buyer,403)
    expect(403,"courses",{"action":"publishLessons","lessons":selected},buyer)
    uid=expect(200,"account",session=buyer)[1]["accountId"]
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES (:'uid',:'mid')",uid=uid,mid=common)
    personal=expect(200,"courses/"+a,session=buyer)[1]
    assert [row["id"] for row in personal["materials"]]==[common]
    assert other not in json.dumps(personal) and "Модуль" not in json.dumps(personal, ensure_ascii=False)
    assert other not in json.dumps(expect(200,"lessons/"+common,session=buyer)[1])
    assert "Закрытая ссылка" not in page(route,buyer)
    # Only the listed widths are made. A file that is no picture comes as it is.
    page(file+"?w=801",buyer,400)
    assert page(file,buyer)==page(file+"?w=800",buyer)=="abc"
    assert a not in json.dumps(expect(200,"courses",session=buyer)[1])
    sql("UPDATE access_material_grants SET expires_at=now() WHERE account_id=:'uid'",uid=uid)
    page(file,buyer,403)
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'uid',:'cid')",uid=uid,cid=a)
    assert "Закрытая ссылка" in page(route,buyer)
    assert "Независимый урок" in page("/courses/"+a,buyer)
    assert "Первая редакция" in page(route,buyer)
    assert f'href="{reference}"' in page(route,buyer)
    assert page(file,buyer)=="abc"
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'uid' AND course_id=:'cid'",uid=uid,cid=a)
    page(file,buyer,403)
    page(route,buyer,403)
    sql("UPDATE access_course_grants SET expires_at=NULL WHERE account_id=:'uid' AND course_id=:'cid'",uid=uid,cid=a)
    assert 'form="release-lesson"' in page(route+"?edit=1",author)
    page(route+"?edit=1",buyer,403)
    page(route.replace(a,b),buyer,403)
    page("/author/materials/"+common,buyer,403)
    material("edit",materialId=common,blockId=block["id"],version=1,body={"kind":"text","style":"heading","text":"Вторая редакция"})
    assert "Первая редакция" in page(route,buyer)
    for cid in (a,b):
        assert "Вторая редакция" not in page(route.replace(a,cid),author)
    def visibility(generation,opened,code=200):
        command("publishLessons",code,lessons=[{"materialId":common,"version":version+1,"visibility":{"open":opened,"expectedGeneration":generation}}])
    visibility(1,True)
    visibility(2,False)
    visibility(1,True,409)
    command("publishLessons",lessons=[{"materialId":common,"version":version+1}])
    page(file,code=401)
    page(route,code=401)
    visibility(4,True)
    for cid in (a,b):
        assert "Вторая редакция" in page(route.replace(a,cid))
    sql("UPDATE materials_drafts SET title='Новый заголовок черновика' WHERE id=:'mid'",mid=common)
    guest_outline=expect(200,"courses/"+a)[1]
    assert [item["title"] for item in guest_outline["materials"]]==["Общий урок"]
    assert "Новый заголовок черновика" not in page("/courses/"+a)
    assert page(file)=="abc"
    page(route+"?edit=1",code=401)
    expect(409,"materials",{"action":"edit","materialId":common,"blockId":block["id"],"version":1,"body":{"kind":"text","style":"heading","text":"Конфликт"}},author)
    conflicted=material("read",materialId=common)
    command("publishLessons",409,lessons=[{"materialId":common,"version":conflicted["publication"]["version"]}])
    assert "Вторая редакция" in page(route)
    material("edit",materialId=common,blockId=block["id"],version=3,body={"kind":"text","style":"heading","text":"Третья редакция"})
    command("publishLessons",lessons=[{"materialId":common,"version":version+3}])
    assert "Третья редакция" in page(route)
    row=command("save",courseId=a,version=3,entries=[module])
    assert "Третья редакция" in page(route)
    row=command("publishProgramme",courseId=a,version=row["version"])
    page(route,code=404)
    assert "Третья редакция" in page(route.replace(a,b))
    module["lessons"].insert(0,positions[0])
    row=command("save",courseId=a,version=row["version"],entries=[module])
    command("publishProgramme",courseId=a,version=row["version"])
    assert "Третья редакция" in page(route)
    # A file replaced in the draft is served until the release and stops with it.
    draft=material("read",materialId=common)["draft"]
    attached=next(b for b in draft["blocks"] if b["body"]["kind"]=="file")
    renewed=material("upload",materialId=common,mime="application/octet-stream",data="ZGVm")["assetId"]
    material("edit",materialId=common,blockId=attached["id"],version=attached["version"],body={"kind":"file","text":"Тетрадь","assetId":renewed})
    assert page(file)=="abc"
    page(file.replace(asset,renewed),code=404)
    command("publishLessons",lessons=[{"materialId":common,"version":material("read",materialId=common)["publication"]["version"]}])
    page(file,code=404)
    assert page(file.replace(asset,renewed))=="def"
    assert sql("SELECT count(*) FROM access_course_grants WHERE account_id=:'uid' AND course_id=:'cid'",uid=uid,cid=a)=="1"


role("grant")
try:
    check()
    ref=f"stand-{revision}/programmes.json"
    entry=dict(revision=revision,date=date.today().isoformat(),result="passed",provider="none",reference=ref,
               actual="Две программы получили общую редакцию. Групповой выпуск атомарен. Черновик скрыт, прямой адрес и вложение проверяют право из PostgreSQL. После удаления и возврата позиции прежний адрес урока работает.")
    report=Path(".evidence")/ref
    report.parent.mkdir(parents=True,exist_ok=True)
    report.write_text(json.dumps(entry,ensure_ascii=False,indent=2))
    registry=Path(".evidence/feature-checks/31.json")
    registry.parent.mkdir(parents=True,exist_ok=True)
    record=json.loads(registry.read_text()) if registry.exists() else {"evidence":[],"ownerAcceptance":[]}
    record["evidence"].append(entry)
    with NamedTemporaryFile(mode="w",dir=registry.parent,delete=False) as f:
        json.dump(record,f,ensure_ascii=False,indent=2)
        tmp=Path(f.name)
    tmp.chmod(0o644)
    tmp.replace(registry)
    card=page("/author/verification",author).split('<article id="check-31">',1)[1].split("</article>",1)[0]
    assert 'data-status="passed"' in card and ref in card
    print(json.dumps(entry,ensure_ascii=False))
finally:
    role("revoke")
