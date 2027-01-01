"""Private links in a programme, including direct access to an open lesson."""
from concurrent.futures import ThreadPoolExecutor
from stand_lock import hold_lock
import time
from pathlib import Path
from uuid import uuid4
import json
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from cabinet_fixture import web
from club_library_fixture import expire_while_loading
from cabinet_fixture import account, expect, sql, output, revision, status

from cabinet_fixture import cookie
if sql("SELECT count(*) FROM identity.author WHERE user_id='local-author'") == "1":
    email, author = None, cookie(expect(200, "auth/local-role", dict(role="author"))[0])
else:
    email, author = account()
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
bundle = json.loads(Path("tests/fixtures/club-library.json").read_text())
bundle["id"] = "case-" + uuid4().hex
key = dict(id=bundle["id"], version=bundle["version"])
link = dict(kind="clubComponent", bundleId=key["id"], componentId="review", text="Закрытое пояснение")
library = "courses/club-library/author"

def command(path, action, code=200, **args):
    return expect(code, path, dict(action=action, **args), author)[1]

def run():
    cid = command("courses", "create", title="Контрольный курс")["id"]
    mid = command("courses", "addLesson", courseId=cid, version=1, title="Проверка", text="Открытый текст", publish=True)["materialId"]
    command("courses", "publishProgramme", courseId=cid, version=2)
    user = expect(200, "account", session=buyer)[1]["accountId"]
    def grant(kind):
        sql("""INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
               VALUES (gen_random_uuid(),:'u',:'kind',:'cid',now()+interval '1 month')""",
            u=user, kind=kind, cid=cid)
    grant("course")
    command(library, "uploadBundle", bundle=bundle)
    command("materials", "append", 404, materialId=mid, body=link)
    command(library, "publishBundle", **key, expectedRevision=0)
    expect(403, library, dict(action="components"), buyer)
    command("materials", "append", 404, materialId=mid, body=dict(link, componentId="unknown"))
    block = command("materials", "append", materialId=mid, body=link)["draft"]["blocks"][-1]
    assert block["body"] == link
    def publish(opened):
        info = command("materials", "read", materialId=mid)["publication"]
        lesson = dict(materialId=mid, version=info["version"],visibility=dict(open=opened, expectedGeneration=info["generation"]))
        command("courses", "publishLessons", lessons=[lesson])
    def check(session, visible, course=True):
        for prefix in (["", f"courses/{cid}/"] if course else [""]):
            result = expect(200, prefix+"lessons/"+mid, session=session)[1]
            data = json.dumps(result, ensure_ascii=False)
            for field in [link["text"], block["id"], key["id"], "clubComponent", "componentId", "Разбор"]:
                assert (field in data) == visible, (field,visible)
            assert "instructions" not in data
            if visible:
                assert len(result["components"]) == 1
                assert result["components"][0]["componentId"] == "review"
    publish(False)
    # cedd639b reads a strict resource body, then drops it unless its UUID
    # resolves to a published resource. Check both snapshots before any filtering.
    for table in ["materials_drafts","materials_publications"]:
        raw = json.loads(sql(f"SELECT blocks FROM {table} WHERE id=:'mid'",mid=mid))
        stored = raw[-1]["body"]
        assert set(stored) == {"kind","resourceId","text"} and stored["kind"] == "resource" and stored["text"]
        assert key["id"] not in str(raw) and link["text"] not in str(raw)
        assert not sql("SELECT id FROM catalogue_resources WHERE published IS NOT NULL AND id=:'ref'::uuid",ref=stored["resourceId"])
    check(buyer,False)
    check(author,True)
    address = f"courses/{cid}/lessons/{mid}?placement={block['id']}"
    expect(404, address, session=buyer)
    assert expect(200, address, session=author)[1]["components"][0]["componentId"] == "review"
    for session, code in [(author, 200), (buyer, 403)]:
        path = f"/club-library/set/{key['id']}/review?course={cid}&lesson={mid}&block={block['id']}"
        try:
            response = urlopen(Request(web+path, headers={"Cookie":session}), timeout=10)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == code, response.status
            text = response.read().decode()
            assert (link["text"] in text) == (code == 200)
            assert "cl-choice" not in text
    publish(True)
    check(None,False,False)
    check(buyer,False)
    grant("club")
    check(buyer,True)
    expire_while_loading(user, lambda: check(buyer,False,False))
    grant("club")
    def visits():
        return sql("SELECT count(*) FROM activity.event WHERE kind='lesson.opened' AND objects->>'account'=:'u' AND objects->>'lesson'=:'mid'", u=user,mid=mid)
    before = int(visits())
    expect(200, "lessons/"+mid, session=buyer)
    assert int(visits()) == before+1
    for target, code in [(block["id"],200),(block["id"],200),(str(uuid4()),404)]:
        path = f"/club-library/set/{key['id']}/review?course={cid}&lesson={mid}&block={target}"
        try:
            response = urlopen(Request(web+path,headers={"Cookie":buyer}),timeout=10)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == code, response.status
            assert (link["text"] in response.read().decode()) == (code==200)
    assert int(visits()) == before+1, "Resource checks recorded lesson visits"
    # Re-check all visible resources twice without turning copies into visits.
    publish(False)
    cards = []
    ordinary = []
    for name in ("План", "Задание"):
        card = command("courses/resources","saveResource",draft=dict(
            title=name,type="Шаблон",topics=["Обучение"],example=name,description="Образец"))
        cards.append(command("courses/resources","publishResource",id=card["id"],version=card["version"]))
        placement = dict(kind="resource",resourceId=card["id"],text=name)
        ordinary.append(command("materials","append",materialId=mid,body=placement)["draft"]["blocks"][-1])
    publish(False)
    def lesson(copy=False, session=buyer, code=200):
        headers = {"Cookie":session} if session else {}
        if copy:
            headers["X-Resource-Bundle"] = "1"
        try:
            response = urlopen(Request(web+f"/courses/{cid}/lessons/{mid}",headers=headers),timeout=10)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == code, response.status
            return response.read().decode()
    before = int(visits())
    assert "data-resource-bundle" in lesson()
    # The stored type stays compatible, only its visible name changes.
    for path,session in [("/author/resources",author),("/courses/resources/"+cards[0]["id"],buyer)]:
        with urlopen(Request(web+path,headers={"Cookie":session}),timeout=10) as response:
            html = response.read().decode()
            assert "Файл для агента" in html and ">Шаблон<" not in html and "· Шаблон" not in html
    for _ in range(2):
        result = lesson(True)
        assert "data-resource-bundle" in result and "Задание" in result
    assert int(visits()) == before+1, "Bulk copy recorded visits"
    assert "Открытый текст" not in result and link["text"] not in result
    assert "data-resource-bundle" not in lesson(True,None,401)
    assert "data-resource-bundle" in lesson()
    for card in cards:
        command("courses/resources","hideResource",id=card["id"],version=card["version"])
    assert "data-resource-bundle" not in lesson(True,code=404)
    assert int(visits()) == before+2
    for resource in ordinary:
        command("materials","removeResource",materialId=mid,blockId=resource["id"],version=resource["version"])
    publish(True)
    # Publish a newer draft as cedd639b did, updating blocks but not component_links.
    command("materials","append",materialId=mid,body=dict(kind="text",style="paragraph",text="Дополнение"))
    def rollback_publish():
        sql("""INSERT INTO materials_publications(id,title,blocks,version,open)
               SELECT id,title,blocks,version,true FROM materials_drafts WHERE id=:'mid'
               ON CONFLICT(id) DO UPDATE SET generation=materials_publications.generation+1,
               title=excluded.title,blocks=excluded.blocks,version=excluded.version""",mid=mid)
    rollback_publish()
    check(buyer,True)
    check(None,False,False)

    def revise(text):
        blocks = command("materials","edit",materialId=mid,blockId=block["id"],
                         version=block["version"],body=dict(link,text=text))["draft"]["blocks"]
        return next(b for b in blocks if b["id"] == block["id"])
    block = revise("Новое пояснение")
    check(buyer,True)
    rollback_publish()
    link["text"] = block["body"]["text"]
    check(buyer,True)
    check(None,False,False)
    block = revise("Ещё не выпущено")
    check(buyer,True)
    snapshot = json.loads(sql("SELECT jsonb_build_array(blocks,component_links) FROM materials_publications WHERE id=:'mid'",mid=mid))
    assert link["text"] not in str(snapshot[0]) and key["id"] not in str(snapshot[0])
    assert list(snapshot[1].values()) == [link]
    assert block["body"]["text"] not in str(snapshot)
    # Pause after lesson admission. A withdrawal before link resolution must hide the whole block.
    with ThreadPoolExecutor(max_workers=1) as pool:
        with hold_lock(f"DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtextextended('{user}',40)); END $$"):
            waiting = pool.submit(check, buyer, False, False)
            deadline = time.monotonic()+5
            while sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted") == "0":
                assert not waiting.done() and time.monotonic() < deadline
                time.sleep(.04)
            command(library, "hideBundle", **key, expectedRevision=1)
        waiting.result()
    check(buyer,False)
    command(library, "publishBundle", **key, expectedRevision=2)
    check(buyer,True)
    sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club'",u=user)
    check(buyer,False)
    command("materials","removeResource",materialId=mid,blockId=block["id"],version=block["version"])
    publish(True)
    grant("club")
    check(buyer,False)
    command(library,"hideBundle",**key,expectedRevision=3)

if email: output(*role,"grant",data=email)
try:
    run()
finally:
    if email: output(*role,"revoke",data=email)
print(json.dumps(dict(revision=revision, passed=True)))
