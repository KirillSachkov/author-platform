"""Exercise enrollment against the owned PostgreSQL stand and the synthetic bank."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import secrets
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, revision, sql, web
from support_bank_fixture import attempt, container, notify, setup

setup()
email, author = account()
_, student = account()
_, other = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
path = "commerce/club-enrollment"
waitlist = "commerce/club-waitlist"
token = secrets.token_urlsafe(32)
checks = []


def setting():
    return expect(200, path, session=author)[1]


def save(mode, window=None):
    command = dict(revision=setting()["revision"], mode=mode, window=window)
    return expect(200, path, command, author)[1]


def delegate(code, body=None):
    request = Request(web + "/api/v1/" + path,
                      data=None if body is None else json.dumps(body).encode(),
                      headers={"Origin": web, "Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        response = urlopen(request, timeout=7)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (response.status, code)
        return json.load(response)


def quote(session=None):
    return expect(200, "commerce/offers/" + tariff + "?source=previous", session=session)[1]["offers"][0]


def order(buyer, expected=200):
    oid = str(uuid4())
    expect(expected, "commerce/orders", dict(id=oid, offer=tariff), buyer)
    assert sql("SELECT count(*) FROM commerce_orders WHERE id=:'id'", id=oid) == ("1" if expected==200 else "0")
    return oid


def page(route, buyer):
    with urlopen(Request(web+route, headers={"Cookie": buyer} if buyer else {}), timeout=7) as reply:
        return reply.read().decode()


def blocked(buyer, checkout):
    before = sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=checkout)
    expect(409, "commerce/attempts", dict(order=checkout,connection="test"), buyer)
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'id'", id=checkout) == before


def terms_at(at):
    return at.isoformat(timespec="milliseconds")


output(*role,"grant",data=email)
try:
    expect(401, path)
    expect(403, path, session=student)
    expect(403, path, dict(mode="open", revision=0, window=None), student)
    expect(200, "delegation/connect", dict(fingerprint=sha256(token.encode()).hexdigest()), author)
    start = delegate(200)
    assert start == setting() and start["authorized"] is True
    change = dict(mode="open", revision=start["revision"], window=None)
    expect(400, path, dict(change, authorized=True), author)
    delegate(200, change)
    expect(409, path, change, author)
    expect(200, "delegation/revoke", {}, author)
    delegate(401)
    checks.append("Доступ автора и подключения, отзыв, отказ ученику, отклонение устаревшей версии.")

    tariff = str(uuid4())
    price = 32000
    expect(200, "commerce/tariffs", dict(id=tariff,months=1,recurring=False,amount=price,notify=False), author)
    direct = "/offers/" + tariff + "?source=previous"
    assert quote()["methods"] and quote(student)["methods"]
    pending = order(student)
    payment = attempt(student,pending,price,"test")
    unpaid = order(other)
    config = save("waitlist")
    assert config["effective"] == "waitlist"
    assert not quote()["methods"] and not quote(other)["methods"]
    assert 'data-club-waitlist' in page(direct,other)
    assert 'data-club-waitlist' in page("/club",other)
    assert 'name="method"' not in page("/orders/"+unpaid,other)
    assert 'returnTo=' in page(direct,None)
    order(other,409)
    blocked(other,unpaid)
    signup = dict(action="join", revision=config["revision"])
    expect(401, waitlist, signup)
    with ThreadPoolExecutor(2) as pool:
        joins = list(pool.map(lambda _:expect(200,waitlist,signup,other)[1],range(2)))
    assert joins==[{"waiting":True}]*2
    assert setting()["waiting"]==config["waiting"]+1
    assert quote(other)["enrollment"]["waiting"] and not quote(student)["enrollment"]["waiting"]
    assert 'Выйти из листа' in page(direct,other)
    expect(200, waitlist, {"action":"leave"}, other)
    assert not quote(other)["enrollment"]["waiting"]
    expect(200, waitlist, signup, other)
    checks.append("Одна запись при параллельной отправке, выход и повтор, текущий режим на старой ссылке, в клубе и неоплаченном заказе.")

    save("closed")
    expect(409, waitlist, signup, student)
    order(other,409)
    blocked(other,unpaid)
    assert "Набор закрыт" in page(direct,student)
    assert "data-offer=" not in page(direct,student)
    assert notify(payment)==(200,"OK")
    assert notify(payment)==(200,"OK")
    history = expect(200, "commerce/orders", session=student)[1]
    row = next(item for item in history if item["id"]==pending)
    assert row["issued"] and row["payments"]==1
    assert sql("""SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'id'
               AND kind='club' AND revoked_at IS NULL""",id=pending)=="1"
    assert quote(student)["methods"]
    extension = order(student)
    attempt(student,extension,price,"test")
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'",id=pending)
    assert not quote(student)["methods"]
    order(student,409)
    blocked(student,extension)
    checks.append("Два поздних подтверждения дали один платёж и одно право. Активному доступно продление. После окончания действуют общие правила.")

    now = datetime.now(timezone.utc)
    def window(left,right):
        return dict(mode="open",startsAt=terms_at(now+timedelta(days=left)),endsAt=terms_at(now+timedelta(days=right)))
    assert save("closed",window(1,2))["effective"]=="closed"
    assert not quote(other)["methods"]
    assert save("closed",window(-1,1))["effective"]=="open"
    assert quote(other)["methods"]
    assert save("closed",window(-2,-1))["effective"]=="closed"
    blocked(other,unpaid)
    assert save("waitlist")["effective"]=="waitlist"
    expect(409,waitlist,signup,student)
    assert "Набор в клуб" in page("/author/club",author)
    checks.append("Будущее, действующее и завершённое окно, ручная отмена расписания, запрет устаревшей записи.")
    save("open")
finally:
    output(*role,"revoke",data=email)

report = Path(".evidence") / ("stand-" + revision) / "club-enrollment.json"
report.parent.mkdir(parents=True,exist_ok=True)
report.write_text(json.dumps(dict(revision=revision,result="passed",provider="controlled",checks=checks,
    limitations="Только синтетические данные, без рассылок и настоящих платежей."),ensure_ascii=False,indent=2))
entry = Path(".evidence/feature-checks/149.json")
entry.parent.mkdir(parents=True,exist_ok=True)
result = dict(revision=revision,date=datetime.now(timezone.utc).date().isoformat(),
    result="passed",provider="controlled",actual=" ".join(checks),reference=report.name)
entry.write_text(json.dumps(dict(evidence=[result],ownerAcceptance=[]),ensure_ascii=False,indent=2))
print(json.dumps(dict(revision=revision,checks=len(checks),result="passed")))
