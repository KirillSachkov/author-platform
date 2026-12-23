"""One synthetic club journey on a fresh PostgreSQL stand with controlled transports."""
import base64
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
from urllib.request import Request, urlopen
from uuid import uuid4

from club_terms_fixture import configure_club
from cabinet_fixture import sql
from community_purchase import provider_state_file, start_provider_state, submit_join, wait
from identity_fixture import account, begin, bot, decide, expect, output, prefix, revision, start, status, updates, user, web
from support_bank_fixture import attempt, notify, order_row, purchase, setup

club = "00000000-0000-4000-8000-000000000040"
chat = "-1003802"
folder = Path(".evidence") / ("stand-" + revision)
folder.mkdir(parents=True, exist_ok=True)
email, author = account()
_, member = account()
_, independent = account()
_, late = account()
api = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]
checks = []

def checked(step, observed, provider="none"):
    checks.append(dict(step=step, observed=observed, provider=provider))

def call(path, session, body=None):
    return expect(200, path, body, session)[1]

def course(action, **fields):
    if action=="announce" and fields.get("notify"):
        from approved_message import approved_announcement
        return call("courses",author,approved_announcement(author,fields))
    return call("courses", author, dict(action=action, **fields))

def live(action, **fields):
    return course("live", command=dict(action=action, **fields))["items"][0]

def schedule(title, audience, minutes):
    return live("schedule", id=str(uuid4()), title=title, audience=audience,
                at=(datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat(timespec="seconds"),
                link="https://meeting.example.test/" + uuid4().hex)

def get_page(path, session):
    with urlopen(Request(web+path, headers={"Cookie": session}), timeout=10) as response:
        return response.read()

def pay_club(offer, session):
    order = str(uuid4())
    call("commerce/orders", session, dict(id=order, offer=offer))
    payment = attempt(session, order, 41000, "test")
    assert notify(payment) == (200, "OK")
    wait(lambda: order_row(session, order)["issued"])
    return order

def selection(action, cid):
    call("courses/club", author, dict(action=action, kind="course", id=cid))

def route(event):
    return "courses/live/" + event["id"]

def tick(*args):
    return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", *args))

def membership():
    state = json.loads(output("docker", "exec", bot, "cat", provider_state_file))
    return state["members"].get(chat + ":" + str(user))

def verify():
    setup()
    start_provider_state(dict(members={}, events=[]))
    checked("Вход по коду", "Четыре отдельные сессии из локальной почты Mailpit.", "controlled")
    cid = course("create", title="Первый выпуск")["id"]
    lesson = course("addLesson", courseId=cid, version=1, title="Проверка уровня звука",
                    text="Отметь уровень сигнала.", publish=True)["materialId"]
    course("publishProgramme", courseId=cid, version=2)
    lesson_path = f"courses/{cid}/lessons/{lesson}"
    selection("include", cid)
    course_event = schedule("Созвон группы курса", {"courseId":cid}, 120)
    club_event = schedule("Разбор выпусков участников", {"club":True}, 45)
    previous = schedule("Вопросы о монтаже", {"club":True}, 15)
    live("start", id=previous["id"], version=1, notify=False)
    data = Path("tests/fixtures/recovery.webm").read_bytes()
    recording = call("materials", author, dict(action="create", title="Запись разбора монтажа"))["id"]
    asset = call("materials", author, dict(action="upload", materialId=recording, mime="application/octet-stream",
                                           data=base64.b64encode(data).decode()))["assetId"]
    call("materials", author, dict(action="append", materialId=recording,
         body=dict(kind="file", text="Запись разбора.webm", assetId=asset)))
    version = call("materials", author, dict(action="read", materialId=recording))["publication"]["version"]
    course("publishLessons", lessons=[dict(materialId=recording, version=version)])
    asset_route = "lessons/" + recording + "/assets/" + asset
    if "--browser" in sys.argv:
        from club_acceptance_browser import author_schedule
        author_schedule(author, folder)
    live("record", id=previous["id"], version=2, materials=[recording])
    purchase(author, independent, cid, 30000)
    assert course_event["link"] == call(route(course_event), independent)["items"][0]["link"]
    expect(404, route(club_event), session=independent)
    assert club_event["id"] not in json.dumps(call("courses/live", independent))
    checked("Ученик одного курса", "Отдельная покупка открыла только эфир курса, клубная карточка вернула 404.", "controlled")

    offer = call("commerce/offers", author, dict(title="Полгода в клубе", amount=41000,
        parts=[dict(kind="club", id=club, title="Клуб", days=None, months=6)]))["id"]
    assert offer.encode() in get_page("/club", member)
    member_order = pay_club(offer, member)
    dual_order = pay_club(offer, independent)
    checked("Вступление", "Подписанное подтверждение тестового банка выдало оплаченный период.", "controlled")
    assert cid.encode() in get_page("/courses", member)
    assert recording.encode() in get_page("/"+route(previous), member)
    assert get_page("/api/v1/"+asset_route, member) == data
    assert any(item["id"] == recording for item in call("courses/knowledge", member)["cards"])
    call(lesson_path, member)
    call(lesson_path+"/progress", member, {"completed":True})
    checked("Первая запись и урок", "Приложенный WebM совпал с исходником, запись есть в Знаниях, ученик отметил закрытый урок.")
    proof, token = begin("link", member)
    start(user, token)
    decide(user, proof)
    expect(200, prefix+"complete", proof, member)
    invitation = call("community/club/"+club, member, {})["url"]
    assert submit_join(invitation, user, next(updates), chat)
    wait(lambda: membership() == "member")
    wait(lambda: call("community/club", member)["rows"][0]["state"] == "member")
    checked("Клубная группа", "Локальный обработчик принял заявку. У провайдера и в кабинете состояние member.", "controlled")
    if "--browser" in sys.argv:
        from club_acceptance_browser import member_journey
        member_journey(member, folder, previous["id"], recording, cid, lesson, data)

    selection("archive", cid)
    assert call(lesson_path, member)["completed"]
    assert any(item["id"] == cid and item["state"] == "archived" for item in call("courses/club", member)["items"])
    pay_club(offer, late)
    expect(403, lesson_path, session=late)
    checked("Исключение курса", "Начавший участник сохранил архивный курс с отметкой, присоединившийся позже получил отказ.")

    announcement = str(uuid4())
    course("announce", operationId=announcement, title="Памятка клуба", text="Подготовь вопросы.",
           audience={"club":True}, link="/"+route(club_event), notify=True)
    news = "courses/announcements/" + announcement
    call(news, member)
    assert club_event["link"] == call(route(club_event), member)["items"][0]["link"]
    call(route(club_event)+"/reminder", member, {"enabled":True})
    member_id = call("account", member)["accountId"]
    reserved = {}
    for _ in range(2):
        job = tick("reserve")
        assert job and job["chat"] == str(user)
        kind = sql("""SELECT CASE WHEN announcement_id=:'a' THEN 'announcement'
                      WHEN event_id=:'e' THEN event_notice END FROM funnels.delivery
                      WHERE id=:'id' AND recipient_account=:'member' AND state='sending'""",
                   a=announcement, e=club_event["id"], id=job["id"], member=member_id)
        reserved[kind] = job["id"]
    assert set(reserved) == {"announcement", "reminder"}
    # Move only the two synthetic orders across the paid boundary.
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id IN (:'p',:'q')",
        p=member_order, q=dual_order)
    for job in reserved.values():
        assert tick("dispatch", job) == "suppressed"
        assert sql("SELECT state FROM funnels.delivery WHERE id=:'id'", id=job) == "suppressed"
    assert tick("tick").get("kind") == "idle"
    checked("Отправка после истечения", "Уже зарезервированные объявление и напоминание получили suppressed до отправки.", "controlled")
    for session in (member, independent):
        expect(404, route(club_event), session=session)
        expect(404, route(previous), session=session)
        expect(404, news, session=session)
        expect(403, "lessons/"+recording, session=session)
        expect(403, "community/club/"+club, {}, session)
        assert not call("community/club", session)["rows"]
        index = get_page("/", session) + get_page("/courses/live", session)
        for hidden in (club_event["link"], club_event["id"], previous["id"], announcement, invitation):
            assert hidden.encode() not in index
    from urllib.error import HTTPError
    try:
        get_page("/api/v1/"+asset_route, member)
    except HTTPError as error:
        assert error.code == 403
    else:
        raise AssertionError("Запись выдана после истечения")
    wait(lambda: membership() == "left", timeout=90)
    checked("Удаление из группы", "Рабочий процесс повторно проверил право, управляемый провайдер показал left.", "controlled")
    expect(403, lesson_path, session=member)
    expect(404, route(course_event), session=member)
    call(lesson_path, independent)
    assert call(route(course_event), independent)["items"][0]["link"] == course_event["link"]
    checked("Независимое право", "После конца членства старая ссылка курса и его эфир работают только у самостоятельного покупателя.")

output(*role, "grant", data=email)
try:
    configure_club(author)
    verify()
finally:
    output(*role, "revoke", data=email)
report = folder / "club-acceptance.json"
report.write_text(json.dumps(dict(revision=revision, steps=checks, browser="--browser" in sys.argv,
                                 external=[], ownerAcceptance=[]), ensure_ascii=False, indent=2))
registry = Path(".evidence/feature-checks/74.json")
registry.parent.mkdir(parents=True, exist_ok=True)
history = json.loads(registry.read_text()) if registry.exists() else {"evidence":[]}
history["evidence"].append(dict(revision=revision, date=datetime.now(timezone.utc).date().isoformat(),
    provider="controlled", result="passed", actual="Пройден путь участника от предоплаты до записи, курса и группы. Архив, истечение, очередь сообщений и отдельная покупка проверены на PostgreSQL.",
    reference=str(report.relative_to(".evidence"))))
registry.write_text(json.dumps(history, ensure_ascii=False, indent=2))
print("PASS", revision, report)
