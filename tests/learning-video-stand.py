"""Controlled upload responses, real published recordings, sessions and PostgreSQL."""
import json
import re
import time
from urllib.request import Request, urlopen
from pathlib import Path
from uuid import uuid4

from identity_fixture import account, cookie, expect, output, revision, sql, status, web

project = "00000000-0000-4000-8000-000000000034"
email, author = account()
email_buyer, buyer = account()
_, other = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]

def another_session(email):
    mailbox = status["mailboxUrl"] + "/api/v1/"
    def messages():
        with urlopen(mailbox + "messages", timeout=5) as response:
            return json.load(response)["messages"]
    previous = {m["ID"] for m in messages()}
    expect(200, "auth/request-code", {"email": email})
    for _ in range(50):
        for msg in messages():
            if msg["ID"] in previous or not any(a["Address"] == email for a in msg["To"]):
                continue
            with urlopen(mailbox + "message/" + msg["ID"], timeout=5) as response:
                code = re.search(r"\b\d{6}\b", json.load(response)["Text"])[0]
            return cookie(expect(200, "auth/sign-in", {"email": email, "code": code})[0])
        time.sleep(.1)
    raise AssertionError("Second device did not receive its own sign-in code")

def verify():
    def material(action, **fields):
        return expect(200, "materials", dict(action=action, **fields), author)[1]

    mid = material("create", title="Две учебные записи")["id"]
    videos = []
    for title in ["Наблюдение", "Сравнение"]:
        block = material("append", materialId=mid, body={"kind": "video", "text": title})["draft"]["blocks"][-1]["id"]
        command = dict(action="video_start", materialId=mid, blockId=block, bytes=15,
                       filename="synthetic.mp4", fingerprint="b" * 64)
        fixture = dict(command=command, project=project, external=str(uuid4()), state="done", cookie=author)
        raw = output("docker", "exec", "-i", "-w", "/app/dist/apps", status["project"] + "-api-1",
                     "node", "--input-type=module", "-e", Path("tests/video-provider-fixture.mjs").read_text(),
                     data=json.dumps(fixture))
        reply = json.loads(raw)
        assert reply["code"] == 200
        videos.append(dict(block=block, recording=json.loads(reply["body"])["attempt"]["id"]))
    publication = material("read", materialId=mid)["publication"]
    expect(200, "courses", dict(action="publishLessons", lessons=[
        dict(materialId=mid, version=publication["version"], visibility=dict(open=True, expectedGeneration=0))
    ]), author)
    cid=expect(200,"courses",dict(action="create",title="Повторение"),author)[1]["id"]
    placement = dict(id=str(uuid4()), materialId=mid)
    module_a = dict(id=str(uuid4()), title="Наблюдения", lessons=[placement])
    module_b = dict(id=str(uuid4()), title="Сравнения", lessons=[])
    expect(200, "courses", dict(action="save", courseId=cid, version=1, entries=[module_a, module_b]), author)
    expect(200,"courses",dict(action="publishProgramme",courseId=cid,version=2),author)
    account_id = expect(200, "account", session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'uid',:'cid')", uid=account_id, cid=cid)
    assert expect(200, f"courses/{cid}", session=buyer)[1]["entries"] == [module_a, module_b]
    route = f"courses/{cid}/lessons/{mid}"
    progress = route + "/progress"
    def visit(cookie):
        return expect(200, progress, {"visit": True}, cookie)[1]["visitId"]
    first = visit(buyer)
    for video, seconds in zip(videos, [7.25, 18.5]):
        expect(200, progress, dict(**video, visitId=first, seconds=seconds), buyer)
    with urlopen(Request(web + "/", headers={"Cookie": buyer})) as response:
        home = response.read().decode()
    resume = "/" + route + "#video-" + videos[1]["block"]
    actions = re.findall(r'<a [^>]*href="([^"]+)"[^>]*>(.*?)</a>', home, re.S)
    assert (resume, "Продолжить с 00:18") in [(href, re.sub("<[^>]+>", "", label)) for href, label in actions]
    expect(200,progress,{"completed":True},buyer)
    moved = [dict(module_a, lessons=[]), dict(module_b, lessons=[placement])]
    saved = expect(200, "courses", dict(action="save", courseId=cid, version=3, entries=moved), author)[1]
    expect(200, "courses", dict(action="publishProgramme", courseId=cid, version=saved["version"]), author)
    desktop = another_session(email_buyer)
    assert desktop != buyer
    assert expect(200, f"courses/{cid}", session=desktop)[1]["entries"] == moved
    course = next(c for c in expect(200, "courses/library", session=desktop)[1]["courses"] if c["id"] == cid)
    continue_route = course["continueRoute"]
    assert continue_route == "/" + route + "#video-" + videos[1]["block"]
    resumed_lesson = continue_route.split("#")[0].lstrip("/")
    resumed_seconds = []
    for video, seconds in zip(videos, [7.25, 18.5]):
        playback = expect(200, resumed_lesson + "/playback/" + video["block"], session=desktop)[1]
        assert playback["recording"] == video["recording"] and playback["seconds"] == seconds
        resumed_seconds.append(playback["seconds"])
    second = visit(desktop)
    # A new viewer may deliberately rewind; a delayed write from the previous
    # page cannot rewind or advance that viewer, even on the sibling recording.
    expect(200, progress, dict(**videos[1], visitId=second, seconds=3.75), desktop)
    expect(409, progress, dict(**videos[0], visitId=first, seconds=95), buyer)
    expect(409, progress, dict(**videos[0], visitId=second, seconds=95), other)
    expect(401, progress, dict(**videos[0], visitId=second, seconds=95))
    expect(409, progress, {**videos[0], "recording": videos[1]["recording"], "visitId": second, "seconds": 95}, buyer)
    values = []
    for video, seconds in zip(videos, [7.25, 3.75]):
        playback = route + "/playback/" + video["block"]
        assert expect(200, playback, session=desktop)[1]["seconds"] == seconds
        assert expect(200, playback, session=other)[1]["seconds"] == 0
        assert "seconds" not in expect(200, playback)[1]
        values.append(float(sql("SELECT seconds FROM learning_positions WHERE recording=:'r'", r=video["recording"])))
    assert values == [7.25, 3.75]
    collection = expect(200, "courses/library", session=buyer)[1]["materials"]
    assert collection[0]["route"].endswith("#video-" + videos[1]["block"])
    assert collection[0]["completed"]
    course=expect(200,"courses/library",session=buyer)[1]["courses"][0]
    assert course["continueRoute"]=="/"+route+"#video-"+videos[1]["block"]
    assert expect(200, "courses/library", session=other)[1]["materials"] == []
    proof = Path(".evidence", "stand-" + revision, "personal-progress.json")
    proof.parent.mkdir(parents=True, exist_ok=True)
    proof.write_text(json.dumps({"revision": revision, "databaseSeconds": values,
                                 "resumedAfterModuleMove": resumed_seconds, "completed": True, "guestWrite": 401,
                                 "foreignVisitWrite": 409, "staleWrite": 409, "wrongRecording": 409}, indent=2))
    print("PASS: two recording positions after module move in a new session, deliberate rewind, stale page, guest, another account")

output(*role, "grant", data=email)
try:
    verify()
finally:
    output(*role, "revoke", data=email)
