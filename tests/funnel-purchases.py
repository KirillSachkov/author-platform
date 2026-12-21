"""Check dispatch ordering on the owned controlled history stand."""
from cabinet_fixture import publish_test_offer
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
from secrets import randbelow
import subprocess
from time import monotonic, sleep
from uuid import uuid4

from cabinet_fixture import db, sql
from identity_fixture import account, begin, bot, decide, expect, output, revision, start, update, user
from support_bank_fixture import attempt, container, notify, order_row, setup, wait

AMOUNT = 39040
MATERIAL = "Памятка для проверки отправки"
CLI = ("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js")


def telegram(*args):
    return json.loads(output(*CLI, *args))


def dispatch(reservation):
    return telegram("dispatch", reservation["id"], "relay")


def file_exists(path):
    return subprocess.run(["docker", "exec", bot, "test", "-e", path]).returncode == 0


def relay_started(reservation):
    return file_exists("/tmp/funnel-relay-started-" + reservation["id"])


def until(check, description):
    deadline = monotonic() + 8
    while not check():
        assert monotonic() < deadline, description
        sleep(.05)


@contextmanager
def hold_advisory(key_expression):
    with subprocess.Popen(["docker", "exec", "-i", db, "psql", "-XAtq", "-v",
                           "ON_ERROR_STOP=1", "-U", "platform"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as holder:
        holder.stdin.write(f"SELECT pg_advisory_lock({key_expression});\n\\echo locked\n")
        holder.stdin.flush()
        while holder.stdout.readline().strip() != "locked":
            assert holder.poll() is None
        try:
            yield
        finally:
            holder.stdin.write("\\q\n")
            holder.stdin.flush()
            holder.wait(timeout=5)


@contextmanager
def transaction_barrier(table, timing, row, *, deferred=False):
    """Hold a real API write at a deterministic transaction boundary."""
    key = 100_000_000 + randbelow(900_000_000)
    name = "funnel_test_" + uuid4().hex
    prefix = "CONSTRAINT " if deferred else ""
    mode = "DEFERRABLE INITIALLY DEFERRED " if deferred else ""
    sql(f"""CREATE FUNCTION {name}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock({key}); RETURN NEW; END $$;
        CREATE {prefix}TRIGGER {name} {timing} INSERT ON {table}
        {mode}FOR EACH ROW WHEN ({row}) EXECUTE FUNCTION {name}();""")
    try:
        with hold_advisory(key):
            yield key
    finally:
        sql(f"DROP TRIGGER {name} ON {table}; DROP FUNCTION {name}();")


@contextmanager
def age_dispatch_claim(delivery_id):
    """Simulate an exhausted claim window without holding the stand for two minutes."""
    name = "funnel_test_claim_" + uuid4().hex
    sql(f"""CREATE FUNCTION {name}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.claimed_at := clock_timestamp() - interval '3 minutes'; RETURN NEW; END $$;
        CREATE TRIGGER {name} BEFORE UPDATE OF dispatch_started ON funnels.delivery
        FOR EACH ROW WHEN (NEW.id='{delivery_id}' AND NEW.dispatch_started AND NOT OLD.dispatch_started)
        EXECUTE FUNCTION {name}();""")
    try:
        yield
    finally:
        sql(f"DROP TRIGGER {name} ON funnels.delivery; DROP FUNCTION {name}();")


def wait_for_writer(key):
    until(lambda: sql(
        "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=:'key' AND NOT granted",
        key=key,
    ) == "1", "writer did not reach its transaction barrier")


def wait_for_dispatch_lock(statement, count=1):
    until(lambda: sql(
        """SELECT count(*) FROM pg_stat_activity
           WHERE wait_event='advisory' AND query LIKE :'pattern'""",
        pattern=statement,
    ) == str(count), "dispatch did not wait for the concurrent write")


def step(id, text, *, offer=None, next_step=None):
    return {"id": id, "text": text, "delaySeconds": 0,
            **({"offerId": offer} if offer else {}),
            **({"next": next_step} if next_step else {})}


def check(owner, buyer, later_buyer):
    def offer():
        course = expect(200, "courses", {"action": "create", "title": "Курс для проверки отправки"}, owner)[1]["id"]
        return publish_test_offer({
            "title": "Предложение для проверки отправки", "amount": AMOUNT,
            "parts": [{"kind": "course", "id": course, "title": "Курс", "days": None}],
        }, owner)["id"]

    def checkout(buyer, offer_id, connection="test"):
        order = str(uuid4())
        expect(200, "commerce/orders", {"id": order, "offer": offer_id}, buyer)
        return attempt(buyer, order, AMOUNT, connection)

    def enter(person, steps, tick="tick"):
        # Isolate each payment race from the introduction claimed by the previous case.
        sql("UPDATE funnels.contact SET introduction=NULL WHERE bot='controlled' AND id=:'chat'",chat=str(person))
        source = "reminder_" + uuid4().hex[:10]
        draft = {"title": "Проверка отправки", "material": {"title": "Памятка", "content": MATERIAL},
                 "first": steps[0]["id"], "steps": steps}
        for action, fields in [
            ("save", {"slug": source, "expectedRevision": 0, "draft": draft}),
            ("publish", {"slug": source, "expectedRevision": 1}),
        ]:
            published = expect(200, "funnels", {"action": action, **fields}, owner)[1]
        expect(200, "funnels", {"action": "entry", "source": source, "versionId": published["versionId"]}, owner)
        assert update(person, "/start f_" + source)["kind"] == "queued"
        material = telegram(tick)
        assert (material["chat"], material["document"]) == (str(person), MATERIAL), material
        update(person,"/subscribe")
        return published["versionId"]

    def reserve(person, text, target=None):
        enter(person, [step("reminder", text, offer=target)])
        job = telegram("reserve")
        assert (job["chat"], job["text"]) == (str(person), text), job
        return job

    def approve_link(person, session):
        proof, token = begin("link", session)
        assert start(person, token)["kind"] == "prompt"
        assert decide(person, proof)["kind"] == "message"
        return proof

    def complete_link(proof, session):
        expect(200, "auth/telegram/complete", proof, session)

    target, other = offer(), offer()
    complete_link(approve_link(user, buyer), buyer)
    payment = checkout(buyer, target, "tbank")
    sql("UPDATE commerce_attempts SET status='failed',recheck_order=false WHERE id=:'id'", id=payment["attempt"])
    second = attempt(buyer, payment["order"], AMOUNT, "test")
    assert notify(payment, "AUTHORIZED") == (200, "OK")
    enter(user, [step("reminder", "Покупка ещё не подтверждена", offer=target)])
    assert telegram("legacy-tick") == {"kind": "idle"}
    assert telegram("tick")["text"] == "Покупка ещё не подтверждена"
    enter(user, [step("plain", "Обычный шаг старого бота")], tick="legacy-tick")
    assert telegram("legacy-tick") == {"kind":"idle"}
    assert telegram("tick")["text"] == "Обычный шаг старого бота"

    enter(user, [
        step("reminder", "Предложение уже куплено", offer=target, next_step="other"),
        step("other", "Другое предложение", offer=other, next_step="plain"),
        step("plain", "Обычное сообщение"),
    ])
    reserved = telegram("reserve")
    assert reserved["text"] == "Предложение уже куплено", reserved
    from approved_message import broadcast, message_command
    plan_id = str(uuid4())
    recipients = dict(kind="broadcast",recipients=[str(user)],offerId=target)
    reminder = dict(title="Проверка покупки",body=dict(text="Напоминание подписчику"),target=recipients,sendAt=None)
    message_command(owner,"compose",id=plan_id,expectedRevision=0,draft=reminder)
    version=dict(id=plan_id,expectedRevision=1)
    approval=message_command(owner,"review",**version)["approval"]
    assert approval["eligible"]==[str(user)]
    broadcast(owner,operationId=str(uuid4()),offerId=target,recipients=[str(user)],text="Оплата после подтверждения")
    late = telegram("reserve")
    assert late["text"] == "Оплата после подтверждения"
    assert notify(payment) == (200, "OK")
    assert dispatch(reserved) == "suppressed"
    assert not relay_started(reserved)
    assert telegram("tick")["text"] == "Другое предложение"
    assert telegram("tick")["text"] == "Обычное сообщение"

    assert dispatch(late) == "suppressed" and not relay_started(late)
    assert message_command(owner,"confirm",409,**version,operationId=str(uuid4()),approval=approval,confirmed=True)["error"]=="stale_approval"
    assert message_command(owner,"review",409,**version)["error"]=="empty_audience"
    assert telegram("tick")=={"kind":"idle"}

    def branch(kind, target, yes, no):
        return step(kind.lower(), kind) | {"branch":dict(kind=kind, target=target, yes=yes, no=no)}

    expect(200,"commerce/offers/"+target,session=buyer)
    enter(user, [branch("offerOpened",target,"purchased","wrong"),branch("purchased",target,"purchased_yes","wrong"),
                 step("purchased_yes","Покупка подтверждена",next_step="access"),
                 branch("access","club","wrong","no_club"),
                 step("no_club","Нет клуба"), step("wrong","Неверная ветвь")])
    for text in ["offerOpened","purchased","Покупка подтверждена","access","Нет клуба"]:
        assert telegram("tick")["text"] == text
    assert telegram("tick") == {"kind":"idle"}

    refunded = reserve(user, "Предложение после возврата", target)
    assert expect(200, "support", {
        "action": "refund", "connection": payment["connection"], "external_id": payment["reference"],
    }, owner)[1]["status"] == "confirmed"
    wait(lambda: order_row(buyer, payment["order"])["state"] == "refunded")
    assert dispatch(refunded) == "delivered" and relay_started(refunded)
    repurchased = reserve(user, "Предложение после новой оплаты", target)
    assert notify(second) == (200, "OK")
    assert dispatch(repurchased) == "suppressed" and not relay_started(repurchased)

    # Expiry recovery and the purchase gate must use separate transactions.
    expired = reserve(user, "Просроченная попытка")
    race_payment = checkout(buyer, other)
    reserved = reserve(user, "Оплата одновременно с отправкой", other)
    sql("""UPDATE funnels.delivery SET claimed_at=now()-interval '3 minutes'
           WHERE id=:'delivery'""", delivery=expired["id"])
    with ThreadPoolExecutor(max_workers=2) as pool:
        with transaction_barrier("commerce_payments", "BEFORE", f"NEW.attempt_id='{race_payment['attempt']}'") as gate:
            bank = pool.submit(notify, race_payment)
            wait_for_writer(gate)
            assert telegram("legacy-tick") == {"kind": "idle"}
            sending = pool.submit(dispatch, reserved)
            wait_for_dispatch_lock("SELECT pg_advisory_xact_lock_shared(hashtextextended%")
        assert bank.result(timeout=8) == (200, "OK")
        assert sending.result(timeout=8) == "suppressed"
        assert not relay_started(reserved)

    later = user + 1
    sale = checkout(later_buyer, target)
    assert notify(sale) == (200, "OK")
    proof = approve_link(later, later_buyer)
    approved = reserve(later, "Привязка ещё ожидает подтверждения в кабинете", target)
    assert dispatch(approved) == "delivered" and relay_started(approved)

    reserved = reserve(later, "Привязка завершается одновременно с отправкой", target)
    with ThreadPoolExecutor(max_workers=2) as pool:
        with transaction_barrier("identity.telegram_link", "AFTER", f"NEW.telegram_id='{later}'", deferred=True) as gate:
            completing = pool.submit(complete_link, proof, later_buyer)
            wait_for_writer(gate)
            sending = pool.submit(dispatch, reserved)
            wait_for_dispatch_lock("SELECT pg_advisory_xact_lock_shared(identity.telegram_link_key%")
        completing.result(timeout=8)
        assert sending.result(timeout=8) == "suppressed"
        assert not relay_started(reserved)

    # A provider response can remain pending while checkout commits.
    target = offer()
    sale = checkout(buyer, target)
    enter(user, [
        step("reminder", "Telegram начал отправку и ждёт ответа", offer=target, next_step="next"),
        step("next", "Доставлено после ожидания блокировки"),
    ])
    reserved = telegram("reserve")
    hold = "/tmp/funnel-relay-hold-" + reserved["id"]
    output("docker", "exec", bot, "touch", hold)
    with age_dispatch_claim(reserved["id"]), ThreadPoolExecutor(max_workers=2) as pool:
        try:
            with hold_advisory(f"identity.telegram_link_key('controlled','{user}')"):
                sending = pool.submit(dispatch, reserved)
                wait_for_dispatch_lock("SELECT pg_advisory_xact_lock_shared(identity.telegram_link_key%")
            until(lambda: relay_started(reserved), "Telegram did not start the send")
            assert notify(sale) == (200, "OK")
            assert order_row(buyer, sale["order"])["paid"]
            assert not sending.done(), "the payment must commit while the provider response is pending"
            assert dispatch(reserved) == "stale"
            assert telegram("legacy-tick") == {"kind": "idle"}
        finally:
            output("docker", "exec", bot, "rm", "-f", hold)
        assert sending.result(timeout=8) == "delivered"
    assert telegram("tick")["text"] == "Доставлено после ожидания блокировки"

    target = offer()
    version = enter(user, [step("reminder", "Версия остановлена перед отправкой", offer=target)])
    reserved = telegram("reserve")
    expect(200, "funnels", {"action": "stop", "versionId": version}, owner)
    assert dispatch(reserved) == "suppressed" and not relay_started(reserved)

    reserved = reserve(user, "Контакт отписался перед отправкой", target)
    assert update(user, "/stop")["kind"] == "queued"
    assert dispatch(reserved) == "suppressed" and not relay_started(reserved)
    assert telegram("legacy-tick")["text"] == "Рассылка отключена."
    assert telegram("tick") == {"kind": "idle"}


def main():
    setup()
    email, owner = account()
    _, buyer = account()
    _, later_buyer = account()
    role = ("docker", "exec", "-i", container, "node", "dist/apps/server/author.js")
    output(*role, "grant", data=email)
    try:
        check(owner, buyer, later_buyer)
    finally:
        output(*role, "revoke", data=email)
    print(json.dumps({"result": "PASS", "revision": revision, "provider": "controlled",
                      "purchase": "before dispatch and during provider response",
                      "link": "pending and concurrent completion",
                      "stopAndUnsubscribe": True,
                      "legacyBot": "files delivered, queued marketing retained for guarded dispatch", "refundAndRepurchase": True}))


if __name__ == "__main__":
    main()
