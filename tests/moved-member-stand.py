"""A member moved by the finished transfer keeps the course, the marks and the old link. Synthetic data only."""

from http.client import HTTPConnection
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

from controlled_evidence import report_passed
from identity_fixture import (
    account, begin, cookie, decide, expect, output, prefix, sql, start, status, user, web,
)
from moved_member_fixture import club, moved_buyer, moved_club, moved_rights

person = user + 100
since = "2024-02-01T10:00:00.000Z"
slug = "first-light-" + uuid4().hex[:8]
email, author = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]


def course(action, **fields):
    return expect(200, "courses", dict(action=action, **fields), author)[1]


def news_audience():
    return course("reviewAnnouncement", audience={"club": True}, operationId=str(uuid4()),
                  title="Встреча в клубе", text="Практическое занятие", notify=True,
                  publish=False)["approval"]["audience"]


def old_link(name, expected):
    conn = HTTPConnection(urlparse(web).netloc, timeout=10)
    try:
        conn.request("GET", "/materials/" + name)
        reply = conn.getresponse()
        assert reply.status == (302 if expected else 404), reply.status
        assert reply.getheader("Location") == expected
        assert "Закрытая синтетическая глава" not in reply.read().decode()
    finally:
        conn.close()


output(*role, "grant", data=email)
try:
    cid = course("create", title="Программа прежней площадки")["id"]
    version, lessons = 1, []
    for title in ("Репетиция светового рисунка", "Работа с тенью"):
        added = course("addLesson", courseId=cid, version=version, title=title,
                       text="Закрытая синтетическая глава", publish=True)
        lessons.append(added["materialId"])
        version += 1
    course("publishProgramme", courseId=cid, version=version)
    first, second = lessons
    news_before = news_audience()

    buyer = moved_buyer(person)
    moved_club(buyer, since)
    moved_rights(buyer, since, ("course", cid))
    sql("""INSERT INTO transfer_alias(slug,material,transfer_stamp) VALUES(:'slug',:'first',gen_random_uuid());
           INSERT INTO learning_lessons(account_id,material,completed,updated_at,transfer_stamp)
             VALUES(:'id',:'first',true,:'since',gen_random_uuid());
           INSERT INTO learning_bookmarks(account_id,material_id,saved_at,transfer_stamp)
             VALUES(:'id',:'first',:'since',gen_random_uuid())""",
        slug=slug, first=first, id=buyer, since=since)

    # The old address leads to the same lesson. A guest still cannot read it.
    old_link(slug + "?returnTo=https://other.example.test/", "/lessons/" + first)
    old_link("missing", None)
    expect(401, "lessons/" + first)

    # Telegram opens the moved cabinet, not a new one.
    proof, token = begin("login")
    assert start(person, token)["purpose"] == "login"
    decide(person, proof)
    session = cookie(expect(200, prefix + "complete", proof)[0])
    assert expect(200, "account", session=session)[1]["accountId"] == buyer
    expect(200, "courses/" + cid, session=session)
    lesson = expect(200, "lessons/" + first, session=session)[1]
    assert lesson["completed"] and lesson["saved"]
    assert not expect(200, "courses/" + cid + "/lessons/" + second, session=session)[1]["completed"]
    rooms = expect(200, "community/club", session=session)[1]["rows"]
    assert [room["id"] for room in rooms] == [club]

    with urlopen(Request(web + "/account", headers={"Cookie": session}), timeout=15) as page:
        cabinet = page.read().decode()
    for text in ("Условия переноса", "Курс по прежним условиям", "Клуб по праву на курс"):
        assert text in cabinet, text

    # Membership of the former bot is not consent to optional news.
    preference = "courses/news-preference"
    for category in (preference, "courses/live/preferences/announcements"):
        assert expect(200, category, session=session)[1] == {"enabled": False}
    assert news_audience() == news_before
    expect(200, preference, {"enabled": True}, session)
    assert news_audience() == news_before + 1
finally:
    output(*role, "revoke", data=email)

report_passed(
    300,
    "moved-member.json",
    [
        "Перенесённый участник вошёл через Telegram в свой кабинет и увидел курс, отметку «Изучено», закладку и условия переноса.",
        "Прежняя ссылка открыла тот же урок. Гость прочитать его не смог.",
        "Необязательные новости остались выключены, пока участник не включил их сам.",
    ],
)
