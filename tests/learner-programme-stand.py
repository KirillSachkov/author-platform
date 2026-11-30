"""First completion and later publications through the buyer's real course routes."""
from cabinet_fixture import account, expect, output, sql, status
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
    assert read()["progress"]["total"] == 8
    for i in [0,1,3,4,5,6,7]:
        mark(i)
    progress = read()["progress"]
    assert progress["done"] == 7 and progress["completedAt"] is None
    assert progress["resume"]["id"] == lessons[2]["materialId"]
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
    print("PASS: 7/8, skipped lesson, first completion, two new lessons and stable date")
finally:
    output(*role, "revoke", data=email)
