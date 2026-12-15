"""Run on a disposable stand with no assigned author."""
import json
from pathlib import Path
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
buyer = choose("buyer", author)
panel("/", buyer)
check("/api/v1/author", 403, buyer)
check("/author", 403, buyer)
assert json.loads(check("/api/v1/account", 200, buyer)[1])["email"] == "layout-buyer@example.test"
assert "Практикум полевой записи" in check("/", 200, buyer)[1]
lesson = "/api/v1/courses/00000106-0000-4000-8000-000000000001/lessons/00000106-0000-4000-8000-000000000012"
completed = json.loads(check(lesson, 200, buyer)[1])["completed"]
check(lesson + "/progress", 200, buyer, {"completed": not completed})
choose("guest", buyer)
check("/api/v1/account", 401)
check("/author", 401)
again = choose("buyer")
assert json.loads(check(lesson, 200, again)[1])["completed"] != completed
check(lesson + "/progress", 200, again, {"completed": completed})
choose("guest", choose("author", again))

# A different user with the same address must not inherit demo sign-in.
sql("""BEGIN;
UPDATE identity."user" SET email='former@example.test' WHERE id='local-author';
INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
VALUES ('other-author','Другой автор','author@example.test',true,now(),now());
UPDATE identity.author SET user_id='other-author' WHERE user_id='local-author';
COMMIT;""")
try:
    assert not check(switch, 409, body={"role":"author"})[0].get("Set-Cookie")
    # Rehearse the same account being present *before* the upgrade.
    migration = Path("apps/server/modules/identity/migrations/146-local-author.sql").read_text()
    sql("BEGIN; ALTER TABLE identity.legacy_demo_author RENAME TO saved_demo_author;\n" +
        migration + "\nCOMMIT;")
    try:
        legacy = choose("author")
        assert json.loads(check("/api/v1/account", 200, legacy)[1])["accountId"] == "other-author"
        check("/author", 200, legacy)
        choose("guest", legacy)
    finally:
        sql("""BEGIN;
        DROP TABLE identity.legacy_demo_author;
        ALTER TABLE identity.saved_demo_author RENAME TO legacy_demo_author;
        COMMIT;""")
finally:
    sql("""BEGIN;
    UPDATE identity.author SET user_id='local-author' WHERE user_id='other-author';
    DELETE FROM identity."user" WHERE id='other-author';
    UPDATE identity."user" SET email='author@example.test' WHERE id='local-author';
    COMMIT;""")
print("PASS: fixed roles, origin, host, permissions and session revocation")
