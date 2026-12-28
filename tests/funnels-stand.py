"""Exercise marked entries and author commands against an owned controlled stand."""
import json
from approved_message import broadcast
import os
import subprocess
import time
from tempfile import TemporaryDirectory
from uuid import uuid4
from identity_fixture import account, begin, bot, decide, expect, output, revision, start, status, update, sql

path = "funnels"
expect(401, path, {"action": "list"})
email, owner = account()
expect(403, path, {"action": "list"}, owner)
output("docker", "exec", "-i", status["project"] + "-api-1",
       "node", "dist/apps/server/author.js", "grant", data=email + "\n")

def command(action, status=200, **fields):
    return expect(status, path, {"action": action, **fields}, owner)[1]

def tick(outcome="delivered"):
    return json.loads(output("docker", "exec", bot,
        "node", "dist/apps/telegram/controlled.js", "tick", outcome))

def draft(title):
    return {"title": title, "material": {"title": "Синтетическая памятка", "content": title},
            "first": "start", "steps": [
        {"id": "start", "text": title, "delaySeconds": 0, "choices": [
            {"label": "Первый путь", "next": "a"}, {"label": "Второй путь", "next": "b"}]},
        {"id": "a", "text": "Ветка А", "delaySeconds": 2},
        {"id": "b", "text": "Ветка Б", "delaySeconds": 6}]}

def publish(source, content, previous):
    saved = command("save", slug="demo", expectedRevision=previous, draft=content)
    version = command("publish", slug="demo", expectedRevision=saved["revision"])["versionId"]
    command("entry", source=source, versionId=version)
    return saved["revision"], version

invalid = draft("Цикл")
invalid["steps"][1]["next"] = "start"
invalid_saved = command("save", slug="invalid_demo", expectedRevision=0, draft=invalid)
for result in (invalid_saved, command("preview", slug="invalid_demo")):
    assert result["valid"] is False and result["reason"] == "invalid_graph"
command("publish", 422, slug="invalid_demo", expectedRevision=invalid_saved["revision"])

missing = draft("Неопубликованный урок")
missing["material"] = {"publicationId": str(uuid4())}
saved = command("save", slug="missing_demo", expectedRevision=0, draft=missing)
for result in (saved, command("preview", slug="missing_demo")):
    assert result["valid"] is False and result["reason"] == "publication_required"
assert command("publish", 422, slug="missing_demo", expectedRevision=saved["revision"])["error"] == "publication_required"

first, old = publish("demo_old", draft("Первая версия"), 0)
second, new = publish("demo_new", draft("Вторая версия"), first)
command("entry", 409, source="demo_old", versionId=new)
assert command("preview", slug="demo")["draft"]["title"] == "Вторая версия"

# One message opens an application. The menu command records the same entry.
application = {"label": "Открыть", "url": "https://example.test/app/"}
card = {"title": "Приложение", "singleMessage": True, "material": {"app": application}, "first": "card",
        "steps": [{"id": "card", "text": "Тир-лист", "delaySeconds": 0}]}
saved = command("save", slug="models", expectedRevision=0, draft=card)
assert command("preview", slug="models")["deliveryPreview"] == ["Тир-лист\n[Открыть · https://example.test/app/]\n[Канал Кирилла · https://t.me/sachkov_blog]"]
app_version = command("publish", slug="models", expectedRevision=saved["revision"])["versionId"]
command("entry", source="models", versionId=app_version)
for text in ("/start f_models", "/models"):
    assert update(31020, text)["kind"] == "queued"
    waiting = json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "previous-reserve"))
    assert waiting is None or "app" not in waiting
    sent = tick()
    assert (sent["app"], sent["text"], sent["method"]) == (application, "Тир-лист", "sendMessage")
    assert tick()["kind"] == "idle"
source = next(s for s in command("list", statistics=True)["sources"] if s["source"] == "models")
assert (source["starts"], source["entries"], source["delivered"]) == (1, 2, 2), source
# The address may change behind the same link and command.
moved = {**application, "url": "https://example.test/new/"}
saved = command("save", slug="models", expectedRevision=1, draft=card | {"material": {"app": moved}})
replacement = command("publish", slug="models", expectedRevision=saved["revision"])["versionId"]
command("entry", 409, source="models", versionId=replacement)
command("entry", source="models", previousVersionId=app_version, versionId=replacement)
update(31020, "/models")
assert tick()["app"] == moved
command("stop", versionId=replacement)
update(31020, "/models")
assert tick()["text"] == "Выдача этого материала завершена."
assert tick()["kind"] == "idle"

def enter(contact, source, update_id=None, outcome="delivered"):
    queued = update(contact, "/start f_" + source, update_id=update_id)
    assert queued["kind"] == "queued"
    material = tick(outcome)
    assert material["method"] == "sendDocument" and material["chat"] == str(contact)
    return material

def choose(contact, delivery, index):
    update(contact, f"f:{delivery['id']}:{index}", True)

# A failed delivery does not start the chain. A deliberate retry provides the same file.
assert enter(31001, "demo_old", outcome="unknown")["document"] == "Первая версия"
assert tick()["kind"] == "idle"
receipt = 3500001
assert enter(31001, "demo_old", update_id=receipt)["document"] == "Первая версия"
old_step = tick("unknown")
assert old_step["text"] == "Первая версия" and old_step["outcome"] == "unknown"
update(31001, "/start f_demo_old", update_id=receipt)
assert tick()["kind"] == "idle"
assert enter(31001, "demo_old")["document"] == "Первая версия"
assert tick()["kind"] == "idle"
stats = command("list", statistics=True)
source = next(s for s in stats["sources"] if s["source"] == "demo_old")
assert (source["starts"],source["entries"],source["received"],source["delivered"]) == (1,3,1,2), source
choose(31002, old_step, 1)
assert tick()["kind"] == "idle"
choose(31001, old_step, 0)
choose(31001, old_step, 1)
assert tick()["kind"] == "idle"
until = time.monotonic() + 5
while True:
    step = tick()
    if step.get("kind") != "idle":
        break
    if time.monotonic() > until:
        raise AssertionError("Delayed branch did not become due")
    time.sleep(.15)
assert step["text"] == "Ветка А"
assert tick()["kind"] == "idle"

def branch_state(contact):
    return sql("""SELECT d.state FROM funnels.delivery d JOIN funnels.participation p ON p.id=d.participation_id
        WHERE p.version_id=:'version' AND d.contact_id=:'contact' AND d.step_id='b'""",
        version=new, contact=str(contact))

assert enter(31002, "demo_new")["document"] == "Вторая версия"
choose(31002, tick(), 1)
assert branch_state(31002) == "pending"
update(31002, "/stop")
assert branch_state(31002) == "suppressed"
assert tick()["text"] == "Рассылка отключена."
assert tick()["kind"] == "idle"
assert enter(31003, "demo_new")["document"] == "Вторая версия"
choose(31003, tick(), 1)
assert branch_state(31003) == "pending"
command("stop", versionId=new)
assert branch_state(31003) == "suppressed"
assert tick()["kind"] == "idle"
assert enter(31002, "demo_new")["document"] == "Вторая версия"
assert enter(31003, "demo_new")["document"] == "Вторая версия"
assert tick()["kind"] == "idle"

# Everyone who started gets the messages. The journal keeps who saw the notice above the button.
def consent(contact):
    return sql("""SELECT (c.subscribed_at IS NOT NULL)::text||':'||coalesce(max(e.preference_revision)::text,'-')
        FROM funnels.contact c JOIN funnels.event e ON e.bot=c.bot AND e.contact_id=c.id AND e.action='entry'
        WHERE c.id=:'contact' GROUP BY c.subscribed_at""", contact=str(contact))
for contact, noticed, expected in ((31003, True, "false:-"), (31008, True, "true:2"), (31009, False, "false:-")):
    assert update(contact, "/start f_demo_old", notice=noticed)["kind"] == "queued"
    assert tick()["document"] == "Первая версия"
    assert consent(contact) == expected, (contact, consent(contact))
    if contact != 31003: assert tick()["text"] == "Первая версия"
    assert tick()["kind"] == "idle"
assert update(31009, "/start f_demo_old", notice=True)["kind"] == "queued"
assert tick()["document"] == "Первая версия" and tick()["kind"] == "idle"
assert consent(31009) == "false:-"
update(31008, "/stop")
assert tick()["text"] == "Рассылка отключена."
assert update(31008, "/start f_demo_old", notice=True)["kind"] == "queued"
assert tick()["document"] == "Первая версия" and tick()["kind"] == "idle"
assert consent(31008) == "false:2"

proof, token = begin("link", owner)
start(31004, token)
decide(31004, proof)
expect(200, "auth/telegram/complete", proof, owner)
operation = str(uuid4())
command("test", slug="models", expectedRevision=2, operationId=operation)
trial = tick()
assert (trial["chat"], trial["app"]) == ("31004", moved)
assert tick()["kind"] == "idle"
assert command("status", operationId=operation)["deliveries"] == {"delivered": 1}
rehearsal = draft("Проверка с задержкой в час")
rehearsal["steps"][2]["delaySeconds"] = 3600
saved = command("save", slug="demo", expectedRevision=second, draft=rehearsal)
operation = str(uuid4())
command("test", slug="demo", expectedRevision=saved["revision"], operationId=operation)
assert tick()["chat"] == "31004"
test_step = tick()
assert test_step["chat"] == "31004"
choose(31004, test_step, 1)
assert tick()["text"] == "Ветка Б"
assert tick()["kind"] == "idle"
assert command("status", operationId=operation)["deliveries"] == {"delivered": 3}

operation = str(uuid4())
fields = {"operationId": operation, "recipients": ["31001", "31002", "31001", "31004", "31999"], "text": "Адресная рассылка"}
command("broadcast", 409, **fields)
confirmation = broadcast(owner, **fields)
command("confirm", **confirmation)
command("confirm", 409, **(confirmation | {"id":str(uuid4())}))
assert tick()["chat"] == "31001"
assert tick()["kind"] == "idle"
assert command("status", operationId=operation)["deliveries"] == {"delivered": 1}
mailings = command("list", statistics=True)["broadcasts"]
mail = next(m for m in mailings if m["preview"] == "Адресная рассылка")
assert mail["title"] == "Проверка отправки" and mail["total"] == mail["delivered"] == 1
assert "31001" not in json.dumps(mail)
def reserve_job():
    return json.loads(output("docker","exec",bot,"node","dist/apps/telegram/controlled.js","reserve"))

def dispatch(job):
    return json.loads(output("docker","exec",bot,"node","dist/apps/telegram/controlled.js","dispatch",job["id"]))

# Returning consent cannot revive a claimed message from before /stop.
enter(31007,"demo_old")
claimed=reserve_job()
assert claimed["chat"]=="31007"
update(31007,"/stop")
update(31007,"/subscribe")
assert dispatch(claimed)=="suppressed"
assert tick()["text"]=="Рассылка отключена."
assert tick()["kind"]=="idle"

assert enter(31005,"demo_old")["document"] == "Первая версия"
reserved_step = reserve_job()
assert reserved_step["chat"] == "31005" and reserved_step["text"] == "Первая версия"
command("stop",versionId=old)
assert dispatch(reserved_step) == "suppressed"

operation = str(uuid4())
broadcast(owner,operationId=operation,recipients=["31001"],text="После резервирования")
reserved_broadcast = reserve_job()
assert reserved_broadcast["chat"] == "31001"
update(31001,"/stop")
update(31001,"/subscribe")
assert dispatch(reserved_broadcast) == "suppressed"
assert command("status",operationId=operation)["deliveries"] == {"suppressed":1}

assert tick()["text"] == "Рассылка отключена."

update(31001,"/stop")
assert tick()["text"]=="Рассылка отключена."

# A plain start is enough. A block excludes the person until they return.
def block(contact, status):
    output("docker","exec","-i",bot,"node","dist/apps/telegram/controlled.js","delivered",data=json.dumps({"update_id":0,
        "my_chat_member":{"chat":{"id":contact,"type":"private"},"new_chat_member":{"status":status}}}))
for contact in (31010, 31011): update(contact,"/start")
update(31010,"/stop")
assert tick()["text"]=="Рассылка отключена."
update(31010,"/subscribe")
for contact in (31009, 31010, 31011): block(contact, "kicked")
block(31010, "member")
# Whoever writes has returned, even when Telegram did not tell about it.
update(31011,"/start")
assert tick()["kind"]=="idle"

# Snapshot everyone who started once. New contacts and unsubscribes cannot expand the audience.
operation = str(uuid4())
mass = dict(operationId=operation, recipients="all", text="Все подписчики")
confirm_all = broadcast(owner, **mass)
command("confirm", 409, **(confirm_all | {"operationId":str(uuid4())}))
recipients = []
while True:
    message = tick()
    if message.get("kind") == "idle":
        break
    assert message["text"] == mass["text"]
    recipients.append(message["chat"])
assert len(set(recipients)) == len(recipients)
assert set(recipients) & {"31001","31002","31003","31004","31005","31007","31008","31009","31010","31011"} == {"31003","31005","31007","31010","31011"}
assert enter(31006, "demo_old")["document"] == "Первая версия"
command("confirm", **confirm_all)
assert tick()["kind"] == "idle"
assert command("status", operationId=operation)["deliveries"] == {"delivered": len(recipients)}

with TemporaryDirectory() as directory:
    env = {**os.environ, "XDG_CONFIG_HOME": directory}
    fingerprint = subprocess.check_output(["./author-mcp", "setup", status["project"]], text=True, env=env).strip()
    expect(200, "delegation/connect", {"fingerprint": fingerprint}, owner)
    def mcp_list():
        return json.loads(subprocess.check_output(
            ["node", "dist/tests/mcp-sdk-client.js"], input="funnels\n", text=True, env=env))
    try:
        listed = mcp_list()
        assert not listed["isError"]
        assert {v["versionId"] for v in listed["structuredContent"]["versions"]} == {old, new, app_version, replacement}
    finally:
        expect(200, "delegation/revoke", {}, owner)
    assert mcp_list()["isError"]

output("docker", "exec", "-i", status["project"] + "-api-1",
       "node", "dist/apps/server/author.js", "revoke", data=email + "\n")
print(json.dumps({"revision": revision, "provider": "controlled", "database": "PostgreSQL",
    "parallelVersions": True, "repeatMaterial": True, "duplicateUpdate": True,
    "branchAfterUnknown": True, "foreignBranchRefused": True, "branchDelay": True,
    "invalidDraftRefused": True, "stop": True, "unsubscribe": True, "application": True, "startConsent": True,
    "ownerTestSkipsOneHour": True, "massBroadcast": True, "broadcast": True, "mcpRevocation": True}))
