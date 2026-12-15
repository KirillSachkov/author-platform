"""Run on a disposable stand with no assigned author."""
import json
import subprocess
from http.cookies import SimpleCookie
from urllib.error import HTTPError
from urllib.request import Request, urlopen

state = json.loads(subprocess.check_output(["./stand", "status"]))
assert state["owned"] and state["health"] == "ready"
url = state["url"]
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


author = choose("author")
check("/api/v1/author", 200, author)
check(switch, 400, author, {"role": "buyer", "email": "other@example.test"})
check(switch, 400, author, {"role": "admin"})
check(switch, 403, author, {"role": "guest"}, Origin="https://other.example.test")
check(switch, 404, author, {"role": "guest"}, Host="public.example.test", Origin="http://public.example.test")
check("/api/v1/author", 200, author)
buyer = choose("buyer", author)
check("/api/v1/author", 403, buyer)
assert json.loads(check("/api/v1/account", 200, buyer)[1])["email"] == "layout-buyer@example.test"
assert "Практикум полевой записи" in check("/", 200, buyer)[1]
choose("guest", buyer)
check("/api/v1/account", 401)
choose("guest", choose("author", choose("buyer")))
print("PASS: fixed roles, origin, host, permissions and session revocation")
