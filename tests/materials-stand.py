"""Verify one shared draft over MCP and web on an owned PostgreSQL stand."""
import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from identity_fixture import account, expect, output, sql, status, web, revision

READY_VIDEO = """INSERT INTO materials_video_uploads(id,material,block,project,filename,bytes,fingerprint,state,external,embed,init_sent,duration_seconds)
SELECT gen_random_uuid(),id,(b->>'id')::uuid,:'project','video.mp4',1,repeat('a',64),'ready',gen_random_uuid(),'https://kinescope.io/embed/'||gen_random_uuid(),true,:'seconds'
FROM materials_drafts, jsonb_array_elements(blocks) b WHERE id=:'id' AND b->'body'->>'kind'='video'"""


def direct(path, cookie=None):
    try:
        response = urlopen(Request(web + path, headers={"Cookie": cookie} if cookie else {}), timeout=10)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.read()


async def check(directory, author, buyer):
    env = {**os.environ, "XDG_CONFIG_HOME": directory}
    fingerprint = output("env", "XDG_CONFIG_HOME=" + directory, "./author-mcp", "setup", status["project"])
    expect(200, "delegation/connect", {"fingerprint": fingerprint}, author)
    async with stdio_client(StdioServerParameters(command="./author-mcp", env=env)) as (reader, writer):
        async with ClientSession(reader, writer) as client:
            await client.initialize()

            async def tool(action, **args):
                result = await client.call_tool("material_draft", {"command": {"action": action, **args}})
                assert not result.isError, (action, result.content)
                return result.structuredContent

            async def programme(action, **args):
                result = await client.call_tool("programme", {"command": {"action": action, **args}})
                assert not result.isError, (action,result.content)
                return result.structuredContent

            named = await programme("create",title="Первое название курса")
            cid = named["id"]
            added = await programme("addLesson",courseId=cid,version=named["version"],title="Первое название урока",text="Материал",publish=True)
            mid = added["materialId"]
            released = await programme("publishProgramme",courseId=cid,version=2)
            uid = expect(200,"account",session=buyer)[1]["accountId"]
            sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')",u=uid,c=cid)
            course_name = dict(action="rename",courseId=cid,version=released["version"],title="Новое название курса")
            draft_course = expect(200,"courses",course_name,author)[1]
            assert draft_course["title"]=="Новое название курса"
            stale = await client.call_tool("programme",{"command":{**course_name,"title":"Старая вкладка"}})
            assert stale.isError and stale.structuredContent=={"error":"programme_conflict"}
            assert (await programme("read",courseId=cid))["course"]["title"]=="Новое название курса"
            lesson_version=(await tool("read",materialId=mid))["publication"]["version"]
            await tool("rename",materialId=mid,version=lesson_version,title="Новое название урока")
            expect(409,"materials",dict(action="rename",materialId=mid,version=lesson_version,title="Старая вкладка"),author)
            assert expect(200,"materials",dict(action="read",materialId=mid),author)[1]["draft"]["title"]=="Новое название урока"
            def published_names():
                outline=expect(200,"courses/"+cid,session=buyer)[1]
                return (outline["title"],outline["materials"][0]["title"],expect(200,"lessons/"+mid,session=buyer)[1]["material"]["title"])
            assert published_names()==("Первое название курса","Первое название урока","Первое название урока")
            await programme("publishProgramme",courseId=cid,version=draft_course["version"])
            assert published_names()==("Новое название курса","Первое название урока","Первое название урока")
            await programme("publishLessons",lessons=[dict(materialId=mid,version=lesson_version+1)])
            assert published_names()==("Новое название курса","Новое название урока","Новое название урока")

            data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPgAAAABJRU5ErkJggg=="
            inline = (await tool("upload", materialId=mid, mime="image/png", data=data))["assetId"]
            await tool("append", materialId=mid, body=dict(kind="image", text="Схема", assetId=inline))
            svg_data = base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"/>').decode()
            cover_id = (await tool("upload", materialId=mid, mime="image/svg+xml", data=svg_data))["assetId"]
            cover = dict(kind="image", text="Обложка", assetId=cover_id, cover=True)
            await tool("append", materialId=mid, body=cover)
            duplicate = await client.call_tool("material_draft", {"command":dict(action="append",materialId=mid,body=cover)})
            assert duplicate.isError and duplicate.structuredContent["error"] == "cover_exists"
            def card_image():
                return expect(200,"courses/"+cid,session=buyer)[1]["materials"][0]["fact"]["image"]
            assert card_image() is None
            version = (await tool("read", materialId=mid))["publication"]["version"]
            await programme("publishLessons", lessons=[dict(materialId=mid, version=version)])
            assert card_image() == cover_id
            assert direct("/api/v1/lessons/"+mid+"/assets/"+cover_id,buyer)[0] == 200

            protected = await tool("create", title="Закрытый видеоурок")
            async def publish(edition, **intent):
                return await client.call_tool("programme", {"command":{"action":"publishLessons","lessons":[
                    {"materialId":protected["id"],"version":edition["version"],**intent}
                ]}})
            protected_id = protected["id"]
            initial = (await tool("read",materialId=protected_id))["publication"]
            opened = await publish(initial,visibility={"open":True,"expectedGeneration":0})
            assert not opened.isError
            await tool("append", materialId=protected_id, body={"kind":"video","text":"Наблюдение"})
            # A provider's answer that the product does not let a client write.
            sql(READY_VIDEO, id=protected_id, project="00000000-0000-4000-8000-000000000034", seconds=90)
            fields=dict(materialId=protected_id,blockId=(await tool("read",materialId=protected_id))["draft"]["blocks"][0]["id"])
            notes=await tool("video_annotations",**fields)
            caption=dict(language="ru",vtt="WEBVTT\n\n00:00.000 --> 00:01.000\nНаблюдение")
            saved=dict(**fields,recordingId=notes["recordingId"],version=notes["version"],chapters=[dict(position=2,title="Пример")],tracks=[caption])
            await tool("video_annotations_save",**saved)
            assert expect(200,"materials",dict(action="video_annotations",**fields),author)[1]["tracks"]==[caption]
            expect(400,"materials",{**saved,"version":notes["version"]+1,"action":"video_annotations_save","chapters":[dict(position=90,title="За концом")]},author)
            current = (await tool("read",materialId=protected_id))["publication"]
            closed = await publish(current,visibility={"open":False,"expectedGeneration":current["generation"]})
            assert not closed.isError and closed.structuredContent == {"ok": True}
            expect(401,"lessons/"+protected_id)
            denial = await publish(current)
            assert denial.isError and denial.structuredContent == {"error":"viewer_session_unverified"}

            lesson = await tool("create", title="Синтетическая лаборатория")
            mid, route = lesson["id"], lesson["route"]

            def command(action, expected=200, **args):
                return expect(expected, "materials", {"action": action, "materialId": mid, **args}, author)[1]

            text = {"kind": "text", "style": "quote", "text": "левый сосед"}
            diagram = {"kind": "diagram", "text": "   начало\n┌────┴────┐\n"}
            quiz = {"kind": "interactive", "text": "Что дальше?", "answer": "Финиш"}
            for body in [text, diagram, quiz]:
                row = await tool("append", materialId=mid, body=body)
            a, b, c = row["draft"]["blocks"]
            assert (await tool("read", materialId=mid))["draft"]["blocks"][1]["body"] == diagram
            assert command("read")["draft"]["blocks"][1]["body"] == diagram
            assert "<pre>\n" + diagram["text"] + "</pre>" in direct(route, author)[1].decode()
            command("append", 400, body={"kind":"diagram","text":" \n\t "})
            with ThreadPoolExecutor() as pool:
                web_edit = pool.submit(command, "edit", blockId=a["id"], version=1, body={**text, "text": "Лево"})
                await tool("edit", materialId=mid, blockId=b["id"], version=1, body={**diagram, "text": "А → Б"})
                web_edit.result()
            blocks = (await tool("read", materialId=mid))["draft"]["blocks"]
            assert [block["body"]["text"] for block in blocks] == ["Лево", "А → Б", "Что дальше?"]
            assert blocks[2] == c
            conflict = command("edit", 409, blockId=a["id"], version=1, body=text)["draft"]["blocks"][0]
            assert conflict["alternatives"] == [text] and conflict["body"]["text"] == "Лево"
            assert (await tool("read", materialId=mid))["draft"]["blocks"][0] == conflict
            command("edit", blockId=a["id"], version=conflict["version"], body=text)
            match = (await tool("search", query="А → Б"))["matches"]
            hit = next(m for m in match if m["id"] == mid)["fragments"][0]
            assert (hit["before"], hit["blockId"], hit["after"]) == ("левый сосед", b["id"], "Что дальше?")
            answer_matches = (await tool("search", query="финиш"))["matches"]
            answer = next(m for m in answer_matches if m["id"] == mid)["fragments"][0]
            assert answer == {"before": "А → Б", "blockId": c["id"], "text": "Финиш", "after": None}
            search_html = direct("/author/materials?q=" + quote("финиш"), author)[1].decode()
            assert "А → Б · Финиш</a>" in search_html
            with ThreadPoolExecutor() as pool:
                edit = pool.submit(command, "edit", blockId=b["id"], version=2, body=diagram)
                await tool("move", materialId=mid, blockId=c["id"], beforeBlockId=b["id"])
                edit.result()
            moved = command("read")["draft"]["blocks"]
            assert [block["id"] for block in moved] == [a["id"], c["id"], b["id"]]
            assert moved[1] == c and moved[2] == {**b, "body": diagram, "version": 3}
            command("move", blockId=c["id"], beforeBlockId=None)
            assert [block["id"] for block in (await tool("read", materialId=mid))["draft"]["blocks"]] == [a["id"], b["id"], c["id"]]
            linked = await tool("create", title="Вторая лаборатория")
            await tool("append", materialId=linked["id"], body={"kind":"reference", "target":mid, "text":"Исходник"})
            usages = (await tool("read", materialId=mid))["usages"]
            assert any(u["route"].startswith(linked["route"] + "#") for u in usages)
            asset = (await tool("upload", materialId=mid, mime="image/png", data=data))["assetId"]
            path = "/api/v1/materials/" + mid + "/assets/" + asset
            assert direct(path, author)[0] == 404
            image = {"kind":"image","text":"Синтетическая точка","assetId":asset}
            svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"/>'
            for prefix in ("", "\ufeff", '<?xml version="1.0"?>\n', '\ufeff<?xml version="1.0" encoding="UTF-8"?>\n'):
                raw_svg = (prefix+svg).encode()
                portrait = command("upload", mime="image/svg+xml", data=base64.b64encode(raw_svg).decode())["assetId"]
            image["portraitAssetId"] = portrait
            attached = command("append", body=image)["draft"]["blocks"][-1]
            portrait_path = path.replace(asset, portrait)
            with urlopen(Request(web+portrait_path,headers={"Cookie":author}),timeout=5) as response:
                assert response.read() == raw_svg
                assert response.headers["Content-Disposition"] == "attachment"
                assert "sandbox" in response.headers["Content-Security-Policy"]
            assert direct(path, author) == (200, base64.b64decode(data))
            assert direct(path.replace(mid, linked["id"]), author)[0] == 404
            for session, code in [(None,401), (buyer,403), (author,200)]:
                assert direct(route, session)[0] == code and direct(path, session)[0] == code
                if code != 200:
                    expect(code, "materials", {"action":"edit","materialId":mid,"blockId":a["id"],"version":1,"body":text}, session)
            html = direct(route, author)[1].decode()
            for label in ["<blockquote>левый сосед", diagram["text"], "Переместить выше", "Переместить ниже", "Что дальше?", path, "Вторая лаборатория"]:
                assert label in html, label
            command("edit", blockId=attached["id"], version=1, body=text)
            assert direct(path, author)[0] == 404
            raw = b"Synthetic worksheet"
            file_key = (await tool("upload", materialId=mid, mime="application/octet-stream",
                                   data=base64.b64encode(raw).decode()))["assetId"]
            download = path.replace(asset, file_key)
            command("append", body={"kind":"file","text":"worksheet.txt","assetId":file_key})
            assert direct(download, author) == (200, raw)
            for who, code in [(None,401),(buyer,403)]:
                assert direct(download, who)[0] == code
            with urlopen(Request(web+download,headers={"Cookie":author}),timeout=5) as response:
                assert response.headers["Content-Disposition"] == "attachment"
            assert sql("SELECT jsonb_array_length(blocks) FROM materials_drafts WHERE id=:'mid';",mid=mid) == "5"
            expect(200, "delegation/revoke", {}, author)
            denied = await client.call_tool("material_draft", {"command":{"action":"read","materialId":mid}})
            assert denied.isError
            assert direct(route,author)[0] == 200


assert sql("SELECT count(*) FROM identity.author;") == "0"
email, author = account()
_, buyer = account()
def role(action):
    output("docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js",action,data=email)

role("grant")
try:
    with TemporaryDirectory() as directory:
        asyncio.run(check(directory, author, buyer))
finally:
    role("revoke")
reference = f"stand-{revision}/materials.json"
actual = "MCP и браузерный API сохранили соседние правки, конфликт и его решение. Перемещение сохранило ID и соседнюю правку, диаграмма сохранила отступы. Поиск показал совпадение в ответе с соседним блоком, редактор показал место использования. Автор прочитал используемый файл. Гость получил 401, покупатель 403, после удаления ссылки файл вернул 404."
entry = dict(revision=revision,date=date.today().isoformat(),result="passed",provider="controlled",actual=actual,reference=reference)
report = Path(".evidence") / reference
report.parent.mkdir(parents=True,exist_ok=True)
report.write_text(json.dumps(entry,ensure_ascii=False,indent=2))
registry = Path(".evidence/feature-checks/30.json")
registry.parent.mkdir(parents=True,exist_ok=True)
record = json.loads(registry.read_text()) if registry.exists() else {"evidence":[],"ownerAcceptance":[]}
record["evidence"].append(entry)
with NamedTemporaryFile(mode="w", dir=registry.parent, delete=False) as stream:
    json.dump(record,stream,ensure_ascii=False,indent=2)
    temp = Path(stream.name)
temp.chmod(0o644)
temp.replace(registry)
role("grant")
try:
    code, page = direct("/author/verification", author)
    assert code == 200
    card = page.decode().split('<article id="check-30">',1)[1].split("</article>",1)[0]
    assert 'data-status="passed"' in card and reference in card and revision in card
finally:
    role("revoke")
print(json.dumps(entry,ensure_ascii=False))
