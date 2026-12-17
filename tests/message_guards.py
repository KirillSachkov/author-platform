"""An existing reservation must not authorize its own recipient after an upgrade or relink."""

from uuid import uuid4
from identity_fixture import sql, update, user, updates, output, expect


def welcome_replay():
    number = next(updates)
    sql(
        """INSERT INTO identity.telegram_receipt(bot,update_id,material_contact,reply)
    VALUES('controlled',:'id',activity.contact_ref('controlled',:'chat'),'{"kind":"material"}')""",
        id=number,
        chat=user,
    )
    replay = update(user, "/start", update_id=number)
    assert replay["method"] == "sendMessage" and "Войти через Telegram" in replay["text"]
    assert (
        sql(
            """SELECT reply->>'kind' FROM identity.telegram_receipt WHERE bot='controlled' AND update_id=:'id'""",
            id=number,
        )
        == "message"
    )
    assert update(user, "/start", update_id=number)["kind"] == "ignored"


def no_orphan(transport):
    operation = str(uuid4())
    sql(
        """INSERT INTO funnels.contact(bot,id,seen_entry_at) VALUES('controlled',:'contact',now());
    INSERT INTO funnels.operation(bot,id,action,request) VALUES('controlled',:'op','broadcast','{"action":"confirm","approval":null}');
    INSERT INTO funnels.delivery(id,contact_id,bot,operation_id,kind,body,due_at)
    VALUES(gen_random_uuid(),:'contact','controlled',:'op','broadcast','{"text":"Старый состав"}',now())""",
        contact=user + 55,
        op=operation,
    )
    reserved = transport("reserve")
    assert reserved["chat"] == str(user + 55)
    assert transport("dispatch", reserved["id"]) == "suppressed"
    assert transport("tick") == {"kind": "idle"}


def trial_binding(command, transport, owner, role, email):
    slug = "choice_" + uuid4().hex[:12]
    draft = dict(
        title="Диалог",
        material=dict(title="Записка", content="Свет"),
        first="a",
        steps=[
            dict(
                id="a",
                text="Что дальше?",
                delaySeconds=0,
                choices=[dict(label="К уроку", next="b"), dict(label="Открыть", next="b")],
            ),
            dict(id="b", text="Ответ", delaySeconds=0),
        ],
    )
    saved = command("save", slug=slug, expectedRevision=0, draft=draft)

    def trial():
        op = str(uuid4())
        command("test", slug=slug, expectedRevision=saved["revision"], operationId=op)
        return op

    # The previously valid author no longer owns the role by dispatch time.
    trial()
    assert transport("legacy-tick") == {"kind": "idle"}
    file = transport("reserve")
    assert file["document"] == "Свет"
    output(*role, "revoke", data=email)
    try:
        assert transport("dispatch", file["id"]) == "suppressed"
        assert transport("tick") == {"kind": "idle"}
    finally:
        output(*role, "grant", data=email)
    # A click on a previously delivered keyboard must not reactivate an unlinked chat.
    op = trial()
    assert transport("tick")["document"] == "Свет"
    button = transport("tick")
    assert button["chat"] == str(user) and button["text"] == "Что дальше?"
    trial()
    assert transport("tick")["document"] == "Свет"
    reserved = transport("reserve")
    assert reserved["chat"] == str(user)
    account = expect(200, "account", session=owner)[1]["accountId"]
    sql(
        "DELETE FROM identity.telegram_link WHERE account_id=:'id' AND bot='controlled' AND telegram_id=:'u'",
        id=account,
        u=user,
    )
    update(user, "f:" + button["id"] + ":0", True)
    assert transport("dispatch", reserved["id"]) == "suppressed"
    assert transport("tick") == {"kind": "idle"}
    assert command("status", operationId=op)["deliveries"] == {"delivered": 2}
