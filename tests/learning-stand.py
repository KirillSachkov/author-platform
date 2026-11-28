"""Personal collection through the same account and lesson routes used by the web."""
from identity_fixture import account, expect, output, sql, status
from uuid import uuid4

email, author = account()
_, buyer = account()
_, other = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
library = "courses/library"
expect(401, library)
assert expect(200, library, session=buyer)[1] == {"courses": [], "materials": [], "purchases": [], "botFiles": []}
output(*role, "grant", data=email)
try:
    def course(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), author)[1]
    cid = course("create", title="Учебный маршрут")["id"]
    mid = course("addLesson", courseId=cid, version=1, title="Первый шаг", text="Текст", publish=True)["materialId"]
    course("publishProgramme", courseId=cid, version=2)
    uid = expect(200, "account", session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')", u=uid, c=cid)
    route = f"courses/{cid}/lessons/{mid}"
    alt = course("create", title="Альтернативная программа")["id"]
    course("save", courseId=alt, version=1, entries=[dict(id=str(uuid4()),materialId=mid)])
    course("publishProgramme", courseId=alt, version=2)
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')", u=uid, c=alt)
    expect(200, route + "/progress", {"visit": True}, buyer)
    my_courses = {row["id"]: row for row in expect(200, library, session=buyer)[1]["courses"]}
    assert my_courses[cid]["continueRoute"] == "/" + route
    assert my_courses[alt]["continueRoute"] is None
    complete = {"completed": True}
    expect(401, route + "/progress", complete)
    expect(403, route + "/progress", complete, other)
    expect(200, route + "/progress", complete, buyer)
    assert expect(200, route, session=buyer)[1]["completed"]
    assert expect(200, library, session=buyer)[1]["materials"][0]["id"] == mid
    assert expect(200, library, session=other)[1]["materials"] == []
    course("save", courseId=cid, version=3, entries=[dict(id=str(uuid4()),title="Модуль",lessons=[dict(id=str(uuid4()),materialId=mid)])])
    course("publishProgramme", courseId=cid, version=4)
    assert expect(200, route, session=buyer)[1]["completed"]
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'u'", u=uid)
    expect(403, route, session=buyer)
    expect(403, route + "/progress", complete, buyer)
    assert expect(200, library, session=buyer)[1]["courses"] == []
    assert expect(200, library, session=buyer)[1]["materials"] == []
    print("PASS: collection, private completion, move, grant expiry and direct denials")
finally:
    output(*role, "revoke", data=email)
