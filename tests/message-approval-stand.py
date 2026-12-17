"""Exercise exact-version approval and controlled delivery without any external channel."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4
import json
from concurrent.futures import ThreadPoolExecutor
from approved_message import message_command
from message_guards import welcome_replay, no_orphan, trial_binding, visual_files
from controlled_evidence import report_passed
from identity_fixture import (
    account,
    begin,
    bot,
    decide,
    expect,
    output,
    start,
    status,
    update,
    user,
    sql,
)


def uid():
    return str(uuid4())


def transport(*args):
    return json.loads(
        output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", *args)
    )


def command(action, code=200, **fields):
    return message_command(owner, action, code, **fields)


def save(draft, version=None):
    if not version:
        version = dict(id=uid(), expectedRevision=0)
    saved = command("compose", draft=draft, **version)
    assert saved["revision"] == version["expectedRevision"] + 1
    return dict(id=version["id"], expectedRevision=saved["revision"])


def confirmable(version):
    view = command("review", **version)
    assert view["draft"] == command("message", id=version["id"])["draft"]
    return dict(**version, approval=view["approval"], operationId=uid(), confirmed=True)


def contact(person):
    sql(
        """INSERT INTO funnels.contact(bot,id,seen_entry_at) VALUES('controlled',:'id',now())""",
        id=person,
    )


def status_of(fields):
    return command("status", operationId=fields["operationId"])["deliveries"]


def future():
    return (datetime.now(timezone.utc) + timedelta(days=2)).isoformat().replace("+00:00", "Z")


def telegram_owner():
    auth, token = begin("link", owner)
    start(user, token)
    decide(user, auth)
    expect(200, "auth/telegram/complete", auth, owner)


def trials():
    import base64
    from urllib.request import Request, urlopen
    from urllib.error import HTTPError
    from hashlib import sha256
    from identity_fixture import web

    data = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    encoded = base64.b64encode(data).decode()
    upload = dict(kind="photo", name="Свет.png", data=encoded)
    command("uploadMedia", 400, **dict(upload, data="dGVzdA=="))
    command("uploadMedia", 400, **dict(upload, name="../Свет.png"))
    photo = command("uploadMedia", **upload)["asset"]
    assert command("uploadMedia", **upload)["asset"] == photo
    assert photo["sha256"] == sha256(data).hexdigest()
    address = web + "/api/v1/funnels/media/" + photo["id"]
    for cookie, code in [(None, 401), (account()[1], 403), (owner, 200)]:
        try:
            response = urlopen(
                Request(address, headers={"Cookie": cookie} if cookie else {}), timeout=10
            )
        except HTTPError as e:
            response = e
        with response:
            assert response.status == code
            if code == 200:
                assert response.read() == data and "no-store" in response.headers["Cache-Control"]
    buttons = [dict(label="Открыть памятку", url="https://example.test/guide")]
    body = dict(
        text="<blockquote>Мягкий свет</blockquote>", format="rich", buttons=buttons, media=[photo]
    )
    draft = dict(title="Превью", target=dict(kind="channel"), body=body, sendAt=None)
    forged = dict(body, media=[dict(photo, name="Тень.png")])
    command("compose", 422, id=uid(), expectedRevision=0, draft=dict(draft, body=forged))
    version = save(draft)
    command("trial", 400, **version, operationId=uid(), target=str(user + 1))
    for target in ["owner", "preview"]:
        fields = dict(**version, operationId=uid(), target=target)
        command("trial", **fields)
        command("trial", **fields)
        sent = transport("tick")
        assert (
            sent["method"] == "sendPhoto"
            and sent["media"] == [photo]
            and sent["buttons"] == buttons
        )
        assert sent["chat"] == (str(user) if target == "owner" else "-100800000001")
        assert status_of(fields) == {"delivered": 1}
        assert (
            sql(
                "SELECT count(*) FROM activity.event WHERE objects->>'operation'=:'op'",
                op=fields["operationId"],
            )
            == "0"
        )
    assert transport("tick") == {"kind": "idle"}
    assert (
        sql(
            "SELECT count(*) FROM funnels.contact WHERE id=:'u' AND seen_entry_at IS NOT NULL",
            u=user,
        )
        == "0"
    )
    other = command("uploadMedia", **dict(upload, name="Тень.png"))["asset"]
    document = command("uploadMedia", kind="document", name="Правило.txt", data="dGVzdA==")["asset"]
    for media, method in [([photo, other], "sendMediaGroup"), ([document], "sendDocument")]:
        version = save(dict(draft, body=dict(text="Совет", media=media)), version)
        command("trial", **version, operationId=uid(), target="owner")
        result = transport("tick")
        assert (
            result["method"] == method and result["media"] == media and result["chat"] == str(user)
        )
    assert transport("tick") == {"kind": "idle"}
    checks.append(
        "Файл прочитал только автор. Подмена отклонена. Подпись, фото, альбом и документ проверены на управляемом боте. Пробы отправлены только владельцу и в закрытый канал без событий ученика."
    )


def audience_checks():
    active, late, outside = [str(user + n) for n in (1, 2, 3)]
    contact(active)
    target = dict(kind="broadcast", recipients=[active, late, active])
    draft = dict(title="Занятие", target=target, sendAt=None, body=dict(text="Урок"))
    deny = command("broadcast", 409, operationId=uid(), text="Урок", recipients=[active])
    assert deny["error"] == "confirmation_required"
    version = save(draft)
    command("compose", 409, id=version["id"], expectedRevision=0, draft=draft)
    proof = confirmable(version)
    assert proof["approval"]["audience"] == 1
    assert proof["approval"]["eligible"] == [active]
    for tampered in [
        dict(audience=4),
        dict(eligible=[late]),
        dict(destination="-100800000001"),
        dict(sendAt=future()),
        dict(digest="0" * 64),
    ]:
        command("confirm", 409, **dict(proof, approval=proof["approval"] | tampered))
    command("confirm", 400, **dict(proof, confirmed=False))
    command("confirm", 400, **dict(proof, recipients="all"))
    assert transport("tick") == {"kind": "idle"}
    contact(late)
    command("confirm", 409, **proof)
    newer = confirmable(version)
    assert newer["approval"]["audience"] == 2
    edited = save(dict(draft, body=dict(text="Практикум")), version)
    command("confirm", 409, **newer)
    assert command("message", id=version["id"], revision=1)["draft"] == draft
    proof = confirmable(edited)
    contact(outside)
    with ThreadPoolExecutor(2) as pool:
        for response in pool.map(lambda _: command("confirm", **proof), range(2)):
            assert response["operationId"] == proof["operationId"]
    command("confirm", 409, **dict(proof, operationId=uid()))
    assert status_of(proof) == {"pending": 2}
    reserved = transport("reserve")
    assert reserved["chat"] in [active, late] and reserved["text"] == "Практикум"
    update(int(reserved["chat"]), "/stop")
    assert transport("dispatch", reserved["id"]) == "suppressed"
    assert transport("tick", "unknown")["outcome"] == "unknown"
    assert transport("tick")["text"] == "Рассылка отключена."
    command("confirm", **proof)
    assert status_of(proof) == {"unknown": 1, "suppressed": 1}
    assert transport("tick") == {"kind": "idle"}
    checks.append(
        "Изменения списка и текста сбросили подтверждение. Два повтора создали по одной доставке на адресата. Отписка после резерва остановила отправку. Неизвестный ответ не повторился."
    )


def scheduling():
    draft = dict(
        title="Объявление", target=dict(kind="channel"), body=dict(text="Анонс"), sendAt=future()
    )
    scheduled = save(draft)
    confirm = confirmable(scheduled)
    command("confirm", **confirm)
    assert status_of(confirm) == {"pending": 1} and transport("tick") == {"kind": "idle"}
    assert any(
        i["id"] == scheduled["id"] and i["sendAt"] == draft["sendAt"]
        for i in command("messages")["messages"]
    )
    edited = save(dict(draft, sendAt=None), scheduled)
    assert status_of(confirm) == {"suppressed": 1}
    now = confirmable(edited)
    command("confirm", **now)
    reserved = transport("reserve")
    assert reserved["channel"] == "publish" and reserved["chat"] == now["approval"]["destination"]
    command("cancelMessage", **edited)
    assert transport("dispatch", reserved["id"]) == "suppressed"
    assert status_of(now) == {"suppressed": 1}
    command("review", 409, **edited)
    active = save(dict(draft, sendAt=None), edited)
    publication = confirmable(active)
    command("confirm", **publication)
    result = transport("tick", "rejected")
    assert (
        result["outcome"] == "rejected" and result["chat"] == publication["approval"]["destination"]
    )
    command("confirm", **publication)
    assert status_of(publication) == {"rejected": 1}
    assert transport("tick") == {"kind": "idle"}
    checks.append(
        "Будущая версия не ушла досрочно. Правка закрыла её очередь, отмена остановила резерв. Отказ канала не вызвал повтор."
    )


email, owner = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
checks = []
output(*role, "grant", data=email)
try:
    welcome_replay()
    telegram_owner()
    trials()
    no_orphan(transport)
    visual_files(command, transport, save)
    checks.append(
        "Вложены JPEG, PNG и видео MP4 с отдельным кадром. Заголовки без данных, оборванные файлы и запись без видеодорожки отвергнуты. Бот принял видео и альбом в заданном порядке."
    )
    audience_checks()
    scheduling()
    from message_editor_browser import check_message_editor

    check_message_editor(owner, command, transport)
    checks.append(
        "Для объявления клубу проверены точный текст и число адресатов. Правка после отметки сбросила её. При пустом списке доставок нет."
    )
    trial_binding(command, transport, owner, role, email)
    checks.append(
        "Повтор прежнего /start вернул подсказку о входе. Задание без подтверждения, проба после отзыва роли и шаг после отвязки Telegram остановлены. Старая кнопка не запустила следующий шаг."
    )
    checks.append(
        "На 390 и 1440 пикселях автор добавил кнопку и файл, сбросил галочку правкой, вернул старую версию новой редакцией и подтвердил её один раз."
    )
finally:
    output(*role, "revoke", data=email)
report_passed(157, "message-approval.json", checks)
