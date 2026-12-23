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
    assert replay["method"] == "sendMessage" and replay["platform"] and "Войти через Telegram" in replay["text"] and "подтверди вход здесь" in replay["text"]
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


def synthetic_clip():
    # Synthetic 16x16, single white frame, encoded with ffmpeg as H.264 MP4.
    return (
        "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAALwbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAj90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAG3bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABYm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASJzdGJsAAAAvnN0c2QAAAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBZAAK/+EAF2dkAAqs2V7ARAAAAwAEAAADAAg8SJZYAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAACgAAAAAAAAABhzdHRzAAAAAAAAAAEAAAABAABAAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAAUc3RzegAAAAAAAAAUAAAAAQAAABRzdGNvAAAAAAAAAAEAAAMgAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAIaWxzdAAAAAhmcmVlAAAAHG1kYXQAAAAQZYiEABX//vfJ78Cm61tcgQ=="
    )


def visual_files(command, transport, save):
    # Synthetic 16x16, single white frame, encoded with ffmpeg as JPEG, PNG and H.264 MP4.
    from base64 import b64decode, b64encode

    def upload(kind, name, data, code=200):
        return command("uploadMedia", code, kind=kind, name=name, data=b64encode(data).decode())

    jpeg = b64decode(
        "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEsAAQEAAAAAAAAAAAAAAAAAAAAHAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAEAAQAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8Av4AP/9k="
    )
    png = b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAGUlEQVR4nGP8//8/AymAhSTVoxpGNQwpDQCDXQM7jf4OjwAAAABJRU5ErkJggg=="
    )
    mp4 = b64decode(synthetic_clip())
    for invalid in [jpeg[:3], jpeg[:-2], png[:8], png[:-12], png[:24] + b"\x00" * 4 + png[28:]]:
        upload("photo", "Кадр", invalid, 400)

    def corrupt_child(box):
        start = mp4.index(box) + 4
        return mp4[:start] + b"\x01" * 4 + mp4[start + 4 :]

    for invalid in [
        corrupt_child(b"minf"),
        corrupt_child(b"stbl"),
        mp4.replace(b"vmhd", b"free"),
        mp4.replace(b"stsd", b"free"),
        mp4.replace(b"stbl", b"free"),
        mp4.replace(b"stsd\0\0\0\0\0\0\0\1", b"stsd\0\0\0\0\0\0\0\2"),
        b"1234ftypabcdefgh",
        mp4[:32],
        mp4[:-1],
        mp4.replace(b"vide", b"soun"),
        mp4.replace(b"trak", b"free"),
    ]:
        upload("video", "Ролик", invalid, 400)
    one = upload("photo", "Кадр.jpg", jpeg)["asset"]
    two = upload("photo", "Кадр.png", png)["asset"]
    clip = upload("video", "Ролик.mp4", mp4)["asset"]
    assert [a["mime"] for a in [one, two, clip]] == ["image/jpeg", "image/png", "video/mp4"]
    for media, method in [([clip], "sendVideo"), ([one, clip, two], "sendMediaGroup")]:
        version = save(
            dict(
                title="Упражнение",
                target=dict(kind="channel"),
                body=dict(text="Белый фон", media=media),
                sendAt=None,
            )
        )
        command("trial", **version, operationId=str(uuid4()), target="owner")
        result = transport("tick")
        assert (
            result["method"] == method and result["media"] == media and result["chat"] == str(user)
        )
    assert transport("tick") == {"kind": "idle"}
