"""Run on a disposable stand. Roles switch inside the stand database."""
import json
from cabinet_fixture import account, web as url, sql
from http.cookies import SimpleCookie
from urllib.error import HTTPError
from urllib.request import Request, urlopen

switch = "/api/v1/auth/local-role"


def check(path, expected, cookie="", body=None, **extra):
    headers = {"Origin": url, "Content-Type": "application/json", "Cookie": cookie, **extra}
    request = Request(url + path, headers=headers, data=json.dumps(body).encode() if body else None)
    try:
        response = urlopen(request, timeout=10)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == expected, (path, response.status, expected)
        return response.headers, response.read().decode()


def choose(role, previous=""):
    headers, _ = check(switch, 200, previous, {"role": role})
    cookies = SimpleCookie()
    for item in headers.get_all("Set-Cookie", []):
        cookies.load(item)
    assert cookies and all(item["httponly"] for item in cookies.values())
    if previous:
        check("/api/v1/account", 401, previous)
    if role == "guest":
        assert not any(item.value for item in cookies.values())
        return ""
    return "; ".join(f"{key}={item.value}" for key, item in cookies.items() if item.value)


def panel(path, cookie=""):
    page = check(path, 200, cookie)[1]
    for label in ("Гость", "Ученик", "Автор"):
        assert f">{label}</button>" in page, label


panel("/")
assert "data-local-role" not in check("/", 200, Host="public.example.test")[1]
assert "data-local-role" not in check("/", 200, **{"X-Forwarded-Host":"public.example.test"})[1]
_, ordinary = account()
check("/api/v1/author", 403, ordinary)
author = choose("author", ordinary)
assert json.loads(check("/api/v1/account", 200, author)[1])["accountId"] == "local-author"
panel("/author", author)
check("/api/v1/author", 200, author)
check(switch, 400, author, {"role": "buyer", "email": "other@example.test"})
check(switch, 400, author, {"role": "admin"})
check(switch, 403, author, {"role": "guest"}, Origin="https://other.example.test")
check(switch, 404, author, {"role": "guest"}, Host="public.example.test", Origin="http://public.example.test")
check("/api/v1/author", 200, author)


def course(title, session):
    def command(action, **fields):
        return json.loads(check("/api/v1/courses", 200, session, {"action": action, **fields})[1])
    created = command("create", title=title)
    lesson = command("addLesson", courseId=created["id"], version=created["version"],
                     title="Урок · " + title, text="Текст · " + title, publish=True)
    current = command("read", courseId=created["id"])["course"]
    command("publishProgramme", courseId=created["id"], version=current["version"])
    return created["id"], lesson["materialId"]


def learner_courses(session):
    return {c["id"] for c in json.loads(check("/api/v1/courses/cabinet", 200, session)[1])["courses"]}


published_before = set(sql("SELECT id FROM catalogue_programmes WHERE published IS NOT NULL").split())
first, first_lesson = course("Роли: первый курс", author)
buyer = choose("buyer", author)
panel("/", buyer)
check("/api/v1/author", 403, buyer)
check("/author", 403, buyer)
learner = json.loads(check("/api/v1/account", 200, buyer)[1])
assert learner["email"] == "learner@example.test"
# The learner uses the same catalogue as the author and receives every published course.
assert published_before | {first} <= learner_courses(buyer)
assert sql("SELECT count(*) FROM catalogue_programmes WHERE id::text LIKE '00000106-%'") == "0"
club = "SELECT count(*) FROM access_purchase_rights WHERE account_id=:'uid' AND kind='club' AND revoked_at IS NULL AND expires_at IS NULL"
assert sql(club, uid=learner["accountId"]) == "1"
lesson = f"/api/v1/courses/{first}/lessons/{first_lesson}"
assert json.loads(check(lesson, 200, buyer)[1])["completed"] is False
check(lesson + "/progress", 200, buyer, {"completed": True})
choose("guest", buyer)
check("/api/v1/account", 401)
check("/author", 401)

# A course published later reaches the learner on the next switch; progress stays.
author = choose("author")
second, _ = course("Роли: второй курс", author)
again = choose("buyer", author)
assert {first, second} <= learner_courses(again)
assert json.loads(check(lesson, 200, again)[1])["completed"] is True
assert sql(club, uid=learner["accountId"]) == "1"
choose("guest", choose("author", again))

# The panel signs in whoever is the assigned author, including a real account.
sql("""BEGIN;
INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
VALUES ('other-author','Другой автор','owner@example.test',true,now(),now());
UPDATE identity.author SET user_id='other-author' WHERE user_id='local-author';
COMMIT;""")
try:
    owner = choose("author")
    assert json.loads(check("/api/v1/account", 200, owner)[1])["accountId"] == "other-author"
    check("/author", 200, owner)
    assert json.loads(check("/api/v1/account", 200, choose("buyer", owner))[1])["email"] == "learner@example.test"
finally:
    sql("""BEGIN;
    UPDATE identity.author SET user_id='local-author' WHERE user_id='other-author';
    DELETE FROM identity.session WHERE "userId"='other-author';
    DELETE FROM identity."user" WHERE id='other-author';
    COMMIT;""")
print("PASS: one database, assigned author, learner access, origin, host and session revocation")
