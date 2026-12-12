"""A separate course sale and club selection on a synthetic stand."""
from pathlib import Path
from uuid import uuid4
from cabinet_fixture import account, expect, output, publish_test_offer, status

container = status["project"] + "-api-1"
email, author = account()
_, member = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)

def course(action, **fields):
    return expect(200, "courses", dict(action=action, **fields), author)[1]

try:
    cid = course("create", title="Цвет и ритм")["id"]
    mid = course("addLesson", courseId=cid, version=1, title="Палитра", text="Тест", publish=True)["materialId"]
    course("publishProgramme", courseId=cid, version=2)
    part = dict(kind="course", id=cid, title="Цвет и ритм", days=None)
    offer = publish_test_offer(dict(title="Цвет и ритм", parts=[part], amount=15000), author)["id"]
    sale = "commerce/course-sales"
    off = dict(course=cid, selling=False)
    expect(403, sale, off, member)
    expect(200, sale, off, author)
    expect(404, "commerce/offers/"+offer, session=member)
    expect(200, sale, dict(course=cid, selling=True), author)
    expect(200, "commerce/offers/"+offer, session=member)
    expect(200, sale, dict(offer=offer, members=True), author)
finally:
    output(*role, "revoke", data=email)
