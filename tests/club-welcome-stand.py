"""On a controlled stand, check what a buyer of the club hears after the payment, up to the community."""

import json
import re
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import sql
from club_alerts import chat_only
from club_terms_fixture import ensure_club
from community_purchase import (
    patch_provider_state as patch,
    provider_state_file,
    start_provider_state,
    submit_event,
    submit_join,
    wait,
)
from controlled_evidence import report_passed
from identity_fixture import (
    account, begin, bot, decide, expect, output, prefix, start, status, update, updates, user, web,
)
from support_bank_fixture import attempt, notify, order_row, setup

club = "00000000-0000-4000-8000-000000000040"
chat = "-1003802"
invited = "Нажми кнопку ниже"
hello = "Добро пожаловать!"
letter_subject = "Добро пожаловать в клуб"
forgotten = "Не забудь вступить в сообщество клуба"
setup()
email, owner = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)


def provider():
    return json.loads(output("docker", "exec", bot, "cat", provider_state_file))


def messages(person, outcome="delivered"):
    return [plain(m) for m in provider().get("messages", []) if m["chat"] == str(person) and m["outcome"] == outcome]


def plain(message):
    """The words that Telegram shows without the tags of the platform."""
    return {**message, "text": re.sub(r"</?[a-z]+>", "", message["text"])}


def greetings(person):
    return [m for m in provider().get("greetings", []) if m["entities"][0]["user"]["id"] == person]


def welcome(order):
    return sql("SELECT state||':'||attempts FROM commerce_club_welcomes WHERE order_id=:'id'", id=order)


def reminders(order):
    """How many were sent and whether another one is due."""
    return sql("SELECT reminders||':'||(remind_after IS NOT NULL) FROM commerce_club_welcomes WHERE order_id=:'id'", id=order)


def due(order):
    sql("UPDATE commerce_club_welcomes SET retry_after=now() WHERE order_id=:'id'", id=order)


def next_day(order):
    sql("UPDATE commerce_club_welcomes SET remind_after=now() WHERE order_id=:'id' AND remind_after IS NOT NULL", id=order)


def waited(order):
    sql("""UPDATE commerce_club_welcomes SET waiting_since=now()-interval '11 minutes',retry_after=now()
        WHERE order_id=:'id'""", id=order)


def buy(buyer):
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=tariff, receiptContact="receipt@example.test"), buyer)
    payment = attempt(buyer, order, 41000, "test")
    assert notify(payment) == (200, "OK")
    wait(lambda: order_row(buyer, order)["issued"])
    return payment


def refund(payment):
    result = expect(200, "support", dict(action="refund", connection="test", external_id=payment["reference"]), owner)
    assert result[1]["status"] == "confirmed"


def link(person, buyer):
    proof, token = begin("link", buyer)
    start(person, token)
    decide(person, proof)
    expect(200, prefix + "complete", proof, buyer)


def invitation(message):
    [url] = [b["url"] for b in message["buttons"] if b["url"].startswith("https://t.me/+")]
    return url


def letters(address, subject):
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as reply:
        found = [m for m in json.load(reply)["messages"]
                 if m["Subject"] == subject and m["To"][0]["Address"] == address]
    texts = []
    for letter in found:
        with urlopen(status["mailboxUrl"] + "/api/v1/message/" + letter["ID"]) as reply:
            texts.append(json.load(reply)["Text"])
    return texts


def window(session):
    with urlopen(Request(web + "/api/v1/community/club/window", headers={"Cookie": session})) as reply:
        return reply.status, reply.read().decode()


try:
    ensure_club(owner)
    tariff = expect(200, "commerce/offers", dict(title="Полгода в клубе", amount=41000, parts=[
        dict(kind="club", id=club, title="Клуб", months=6, days=None)]), owner)[1]["id"]

    # While the bot itself is unreachable the message is kept, however long it takes.
    # This needs a stand where no earlier test has started the provider fixture.
    telegram_only = chat_only(user)
    first = buy(telegram_only)
    wait(lambda: sql("SELECT 1 FROM commerce_club_welcomes WHERE order_id=:'id' AND waiting_since IS NOT NULL",
                     id=first["order"]) == "1")
    waited(first["order"])
    wait(lambda: sql("SELECT 1 FROM commerce_club_welcomes WHERE order_id=:'id' AND retry_after>now()",
                     id=first["order"]) == "1")
    assert welcome(first["order"]) == "pending:0"

    # Telegram is the only contact. A refused message is repeated, a repeated notification is not.
    start_provider_state(dict(members={}, events=[], messages=[], greetings=[], relay="rejected"))
    due(first["order"])
    wait(lambda: welcome(first["order"]) == "pending:1")
    assert len(messages(user, "rejected")) == 1 and not messages(user)
    patch(relay="delivered")
    due(first["order"])
    wait(lambda: welcome(first["order"]) == "delivered:2")
    assert notify(first) == (200, "OK")
    [greeting] = messages(user)
    assert greeting["text"].startswith(hello + "\n\nДоступ до ") and invited in greeting["text"]
    assert "data-window-join" in window(telegram_only)[1]
    # The invitation admits its owner at once and nobody else. The group greets the newcomer once.
    personal = invitation(greeting)
    submit_join(personal, user + 41, next(updates), chat)
    assert submit_join(personal, user, next(updates), chat)
    wait(lambda: provider()["members"].get(chat + ":" + str(user)) == "member")
    assert chat + ":" + str(user + 41) not in provider()["members"]
    [newcomer] = wait(lambda: greetings(user))
    assert newcomer["chat_id"] == chat and newcomer["text"] == "Привет, Мария!\nДобро пожаловать!"
    assert window(telegram_only) == (204, "")
    # A person who has joined hears no reminder, even after leaving the group.
    patch(members={chat + ":" + str(user): "left"})
    person = {"id": user}
    submit_event(dict(updateId=next(updates), membership=dict(
        chat={"id": int(chat)}, date=int(time.time()), old_chat_member={"status": "member", "user": person},
        new_chat_member={"status": "left", "user": person})))
    next_day(first["order"])
    wait(lambda: reminders(first["order"]) == "0:false")
    assert len(messages(user)) == 1
    patch(members={chat + ":" + str(user): "member"})

    # A member who pays again hears about the new term only.
    again = buy(telegram_only)
    wait(lambda: welcome(again["order"]) == "delivered:1")
    renewal = messages(user)[-1]
    assert renewal["text"].startswith("Клуб оплачен\n\nДоступ до ")
    assert invited not in renewal["text"] and "t.me/+" not in json.dumps(renewal)
    assert len(messages(user)) == 2 and reminders(again["order"]) == "0:false"

    # Without Telegram the buyer has the letter with both links, then one letter a day.
    address, by_email = account()
    second = buy(by_email)
    [letter] = wait(lambda: letters(address, letter_subject))
    community = "https://telegram.invalid/author_platform_bot?start=community"
    connect = web + "/account?connect=telegram#connect-telegram"
    assert all(text in letter for text in [web + "/", connect, community, "Доступ до "])
    assert welcome(second["order"]) == "pending:0" and connect.removeprefix(web) in window(by_email)[1]
    assert not letters(address, forgotten)
    next_day(second["order"])
    [daily] = wait(lambda: letters(address, forgotten))
    assert connect in daily and community in daily
    assert reminders(second["order"]) == "1:true"
    assert sql("SELECT remind_after>now()+interval '23 hours' FROM commerce_club_welcomes WHERE order_id=:'id'",
               id=second["order"]) == "t"
    # The seventh is the last one.
    sql("UPDATE commerce_club_welcomes SET reminders=6 WHERE order_id=:'id'", id=second["order"])
    next_day(second["order"])
    wait(lambda: reminders(second["order"]) == "7:false")
    assert len(letters(address, forgotten)) == 2

    # A renewal before Telegram is linked adds no second message to the welcome.
    prolonged = buy(by_email)
    assert sql("SELECT renewed FROM commerce_club_welcomes WHERE order_id=:'id'", id=prolonged["order"]) == "t"
    wait(lambda: letters(address, "Клуб оплачен"))

    # The link of the letter gives nothing to a stranger. The owner gets the invitation from it.
    assert "ещё не подключён" in plain(update(user + 42, "/start community"))["text"]
    link(user + 42, by_email)
    wait(lambda: sorted(welcome(p["order"]) for p in (second, prolonged)) == ["delivered:1", "skipped:0"])
    [only] = messages(user + 42)
    assert only["text"].startswith(hello) and invited in only["text"]
    answer = plain(update(user + 42, "/start community"))
    assert answer["text"].startswith("Приглашение в сообщество клуба\n")
    assert submit_join(invitation(answer), user + 42, next(updates), chat)
    wait(lambda: greetings(user + 42))
    assert plain(update(user + 42, "/start community"))["text"].startswith("Ты уже в сообществе клуба")

    # Linked but outside: the bot reminds. When the bot is refused, the letter does.
    mixed_address, mixed = account()
    link(user + 47, mixed)
    fourth = buy(mixed)
    wait(lambda: welcome(fourth["order"]) == "delivered:1")
    next_day(fourth["order"])
    reminder = wait(lambda: [m for m in messages(user + 47) if m["text"].startswith(forgotten)])[0]
    assert invitation(reminder) and not letters(mixed_address, forgotten)
    patch(relay="rejected")
    next_day(fourth["order"])
    [stopped] = wait(lambda: letters(mixed_address, forgotten))
    assert community in stopped and connect not in stopped
    assert reminders(fourth["order"]) == "2:true"
    patch(relay="delivered")

    # A refund leaves nothing to congratulate on and nothing to remind about.
    refunded_address, refunded = account()
    third = buy(refunded)
    refund(third)
    next_day(third["order"])
    wait(lambda: reminders(third["order"]) == "0:false")
    link(user + 43, refunded)
    wait(lambda: welcome(third["order"]) == "skipped:0")
    assert not messages(user + 43) and not letters(refunded_address, forgotten)
    assert "нет доступа в сообщество" in update(user + 43, "/start community")["text"]

    # While Telegram cannot confirm the chat, the message waits, then goes without an invitation.
    patch(offlineChats=[chat])
    silent = buy(chat_only(user + 44))
    wait(lambda: sql("SELECT 1 FROM commerce_club_welcomes WHERE order_id=:'id' AND waiting_since IS NOT NULL",
                     id=silent["order"]) == "1")
    assert welcome(silent["order"]) == "pending:0" and not messages(user + 44)
    waited(silent["order"])
    wait(lambda: welcome(silent["order"]) == "delivered:1")
    [silent] = messages(user + 44)
    assert "можно на главной странице платформы" in silent["text"] and "t.me/+" not in json.dumps(silent)
    patch(offlineChats=[])

    # A lost reply may be a delivered message: it is never repeated.
    patch(relay="unknown")
    fifth = buy(chat_only(user + 45))
    wait(lambda: welcome(fifth["order"]) == "unknown:1")
    # The last refusal ends the attempts.
    patch(relay="rejected")
    returning = chat_only(user + 46)
    sixth = buy(returning)
    wait(lambda: welcome(sixth["order"]) == "pending:1")
    sql("UPDATE commerce_club_welcomes SET attempts=5,retry_after=now() WHERE order_id=:'id'", id=sixth["order"])
    wait(lambda: welcome(sixth["order"]) == "rejected:6")
    due(fifth["order"])
    due(sixth["order"])

    # Membership that has ended begins again with the greeting.
    patch(relay="delivered")
    sql("UPDATE access_purchase_rights SET expires_at=now()-interval '1 day' WHERE purchase_id=:'id'",
        id=sixth["order"])
    seventh = buy(returning)
    wait(lambda: welcome(seventh["order"]) == "delivered:1")
    [again_member] = messages(user + 46)
    assert again_member["text"].startswith(hello)
    assert welcome(fifth["order"]) == "unknown:1" and not messages(user + 45)
    assert welcome(sixth["order"]) == "rejected:6"
    assert [len(greetings(person)) for person in (user, user + 42)] == [1, 1]
finally:
    output(*role, "revoke", data=email)

report_passed(
    70,
    "club-welcome.json",
    [
        "После оплаты бот один раз прислал срок, приветствие и личное приглашение. Заявка по нему сразу одобрена.",
        "В группе бот один раз поздоровался с каждым вступившим по имени.",
        "Покупатель по почте получил письмо со ссылками на платформу, привязку Telegram и бота.",
        "По ссылке из письма посторонний приглашения не получил, владелец доступа получил.",
        "Напоминание пришло через день письмом или в бот и прекратилось после вступления, возврата и седьмого раза.",
        "Повторная оплата дала короткое сообщение без приглашения и напоминаний.",
        "Окно на сайте предложило оставшийся шаг и исчезло после вступления.",
        "Недоступный бот не потерял сообщение. Потерянный ответ и шестой отказ повтора не дали.",
    ],
)
