"""Compare support and learner access when the student has no paid or manually issued offer."""
import json
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, status

owner_email, owner = account()
_, student = account()
student_id = expect(200, "account", session=student)[1]["accountId"]
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]

def command(path, action, **fields):
    return expect(200, path, dict(action=action, **fields), owner)[1]

def course_with_lesson(title):
    course = command("courses", "create", title=title)["id"]
    lesson = command("courses", "addLesson", courseId=course, version=1, title=title, text="Задание", publish=True)["materialId"]
    command("courses", "publishProgramme", courseId=course, version=2)
    return course, lesson

def card(order):
    return command("support", "read", id=order)["student"]["bases"]

def check_basis(bases, target, source, active):
    matches = [(b,r) for b in bases for r in b["rights"] if r["target"] == target and b.get("source") == source]
    assert len(matches) == 1 and matches[0][1]["active"] == active, (target,source,active,matches)
    return matches[0][0]

def lesson(lesson_id, active):
    expect(200 if active else 403,"lessons/"+lesson_id,session=student)

output(*role, "grant", data=owner_email)
try:
    course, course_lesson = course_with_lesson("Основы черчения")
    _, material = course_with_lesson("Контур")
    _, promo = course_with_lesson("Линия")
    product = expect(200,"commerce/offers",{"title":"Практикум","amount":4400,"parts":[
        {"kind":"course","id":course,"title":"Основы черчения","days":None}]},owner)[1]["id"]
    order = str(uuid4())
    expect(200,"commerce/orders",dict(id=order,offer=product),student)
    assert card(order) == []
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'a',:'c')",a=student_id,c=course)
    sql("INSERT INTO access_material_grants(account_id,material_id) VALUES(:'a',:'m')",a=student_id,m=material)
    for target, check in [(course,course_lesson),(material,material)]:
        check_basis(card(order),target,"direct",True)
        lesson(check,True)
    assert command("support","remind",id=order,idempotencyKey=str(uuid4())) == {"state":"delivered"}
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'a'; UPDATE access_material_grants SET expires_at=now() WHERE account_id=:'a';",a=student_id)
    for target, check in [(course,course_lesson),(material,material)]:
        check_basis(card(order),target,"direct",False)
        lesson(check,False)
    assert command("support","remind",id=order,idempotencyKey=str(uuid4())) == {"state":"skipped"}

    # A previously completed, attributed delivery still belongs to this cabinet after unlinking.
    contact=str(uuid4().int%1000000000+1)
    delivery=str(uuid4())
    source="song_"+uuid4().hex[:8]
    sql("""
      INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES(:'a',:'person','controlled');
      INSERT INTO access_publication_deliveries(id,bot,recipient,source,material_id,received_at,grant_id)
        VALUES(:'id','controlled',:'person',:'source',:'m',now(),:'id');
      SELECT activity.append('delivery.delivered',:'id',jsonb_build_object('kind','material','entryUpdate',1,
        'contact',activity.contact_ref('controlled',:'person'),'source',:'source','delivery',:'id'::uuid));
      DELETE FROM identity.telegram_link WHERE account_id=:'a' AND bot='controlled';
      """,a=student_id,person=contact,id=delivery,source=source,m=promo)
    basis=check_basis(card(order),promo,"publication",True)
    assert basis["id"]==delivery and basis["title"]==source
    lesson(promo,True)
    assert command("support","remind",id=order,idempotencyKey=str(uuid4()))=={"state":"delivered"}
    sql("UPDATE access_publication_deliveries SET expires_at=now() WHERE id=:'id'",id=delivery)
    check_basis(card(order),promo,"publication",False)
    lesson(promo,False)
    assert command("support","remind",id=order,idempotencyKey=str(uuid4()))=={"state":"skipped"}
    print(json.dumps({"revision":revision,"directCourse":True,"personalMaterial":True,"attributedPublication":True,
                      "expiry":True,"emailEligibility":True,"provider":"controlled"}))
finally:
    output(*role, "revoke", data=owner_email)
