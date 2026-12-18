"""First completion and later publications through the buyer's real course routes."""
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen
from cabinet_fixture import account, db, expect, output, revision, sql, status, web
from uuid import uuid4

email, author = account()
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)
try:
    def command(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), author)[1]
    cid = command("create", title="Свет и композиция")["id"]
    uid = expect(200, "account", session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')", u=uid, c=cid)
    route = "courses/" + cid
    def read():
        return expect(200, route, session=buyer)[1]
    version = 1
    def add(title, publish=True):
        global version
        lesson = command("addLesson", courseId=cid, version=version, title=title, text="Упражнение", publish=publish)
        version += 1
        return {"id": str(uuid4()), "materialId": lesson["materialId"]}
    def publish(entries):
        global version
        command("save", courseId=cid, version=version, entries=entries)
        command("publishProgramme", courseId=cid, version=version+1)
        version += 2
    lessons = [add("Урок " + str(i+1)) for i in range(8)]
    extra = dict(add("Дополнительная практика"), optional=True)
    draft = add("Черновой план", False)
    module = dict(id=str(uuid4()), title="Основы", lessons=lessons[:4])
    entries = [module, *lessons[4:], extra, draft]
    publish(entries)
    def mark(index, value=True):
        expect(200, "lessons/" + lessons[index]["materialId"] + "/progress", {"completed":value}, buyer)
    def html(path):
        with urlopen(Request(web + path, headers={"Cookie":buyer}), timeout=8) as response:
            return response.read().decode()
    assert read()["progress"]["total"] == 8
    assert "Черновой план" not in html("/"+route+"?published=1")
    assert "Начать</a>" in html("/")
    eighth = route+"/lessons/"+lessons[7]["materialId"]
    expect(200, eighth+"/progress", {"visit":True}, buyer)
    for i in [0,1,3,4,5,6,7]:
        mark(i)
    progress = read()["progress"]
    assert progress["done"] == 7 and progress["completedAt"] is None
    assert progress["resume"]["id"] == lessons[2]["materialId"]
    last_page = html("/"+eighth)
    assert "К пропущенному уроку · Урок 3" in last_page and "7 из 8 пройдено" in html("/"+route+"?published=1")
    assert "Продолжить</a>" in html("/")
    mark(2)
    first = read()["progress"]
    assert first["done"] == 8 and first["completedAt"] and not first["newLessons"]
    new = [add("Новая работа " + str(i)) for i in (1,2)]
    publish([*new, extra, module, *reversed(lessons[4:]), draft])
    after = read()["progress"]
    assert after["completedAt"] == first["completedAt"]
    assert after["done"] == 8 and after["total"] == 10
    assert after["newLessons"] == [p["materialId"] for p in new]
    mark(0, False)
    mark(0)
    assert read()["progress"]["completedAt"] == first["completedAt"]
    rendered = html("/"+route+"?published=1")
    assert "Новые уроки" in rendered and "Курс пройден" in rendered
    # Pause the mark before its account lock, publish a different composition,
    # then let the learner finish the old last lesson through the public operation.
    _, late_buyer = account()
    late_id = expect(200, "account", session=late_buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')", u=late_id, c=cid)
    publish([lessons[0]])
    with subprocess.Popen(["docker","exec","-i",db,"psql","-XAtq","-v","ON_ERROR_STOP=1",
                           "-v","uid="+late_id,"-U","platform"], stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as lock:
        lock.stdin.write("BEGIN; SELECT pg_advisory_xact_lock(hashtextextended(:'uid',62));\n\\echo held\n")
        lock.stdin.flush()
        while True:
            line = lock.stdout.readline()
            assert line, "account lock unavailable"
            if line.strip() == "held": break
        with ThreadPoolExecutor(max_workers=1) as pool:
            incoming=pool.submit(expect,200,"lessons/"+lessons[0]["materialId"]+"/progress",{"completed":True},late_buyer)
            try:
                for _ in range(50):
                    if sql("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted)")=="t": break
                    time.sleep(.05)
                else: raise AssertionError("mark did not reach account lock")
                publish(lessons[:2])
            finally:
                lock.stdin.write("COMMIT;\n\\q\n")
                lock.stdin.flush()
            incoming.result(timeout=12)
    result = expect(200, route, session=late_buyer)[1]["progress"]
    assert (result["done"],result["total"],result["completedAt"]) == (1,2,None)
    endpoint="courses/continuation"
    expect(401,endpoint)
    assert expect(200,endpoint,session=late_buyer)[1]["progress"]==result
    proof = Path(".evidence", "stand-" + revision, "learner-programme.json")
    proof.parent.mkdir(parents=True, exist_ok=True)
    proof.write_text(json.dumps({
        "revision": revision,
        "before": progress["done"],
        "atCompletion": first["done"],
        "afterPublication": [after["done"], after["total"]],
        "newLessons": len(after["newLessons"]),
        "firstCompletedAt": first["completedAt"],
        "afterPublicationCompletedAt": after["completedAt"],
        "duringPublication": [result["done"], result["total"], result["completedAt"]],
    }, indent=2))
    print("PASS: 7/8, skipped lesson, first completion, two new lessons and stable date")
finally:
    output(*role, "revoke", data=email)
