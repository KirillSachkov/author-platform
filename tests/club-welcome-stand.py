"""On a controlled stand, check what a buyer of the club receives after the payment."""

import json
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import sql
from club_alerts import chat_only
from club_terms_fixture import ensure_club
from community_purchase import (
    patch_provider_state as patch,
    provider_state_file,
    start_provider_state,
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
invited = "Нажми «Вступить»"
setup()
email, owner = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)


def provider():
    return json.loads(output("docker", "exec", bot, "cat", provider_state_file))


def messages(person, outcome="delivered"):
    return [m for m in provider()["messages"] if m["chat"] == str(person) and m["outcome"] == outcome]


def welcome(order):
    return sql("SELECT state||':'||attempts FROM commerce_club_welcomes WHERE order_id=:'id'", id=order)


def due(order):
    sql("UPDATE commerce_club_welcomes SET retry_after=now() WHERE order_id=:'id'", id=order)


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


def link(person, buyer):
    proof, token = begin("link", buyer)
    start(person, token)
    decide(person, proof)
    expect(200, prefix + "complete", proof, buyer)


def page(path, session=None):
    with urlopen(Request(web + path, headers={"Cookie": session} if session else {})) as reply:
        return reply.url, reply.read().decode()


def letter(address):
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as reply:
        found = [m for m in json.load(reply)["messages"]
                 if m["Subject"] == "Ты в клубе" and m["To"][0]["Address"] == address]
    if not found:
        return None
    assert len(found) == 1, found
    with urlopen(status["mailboxUrl"] + "/api/v1/message/" + found[0]["ID"]) as reply:
        return json.load(reply)["Text"]


try:
    ensure_club(owner)
    tariff = expect(200, "commerce/offers", dict(title="Полгода в клубе", amount=41000, parts=[
        dict(kind="club", id=club, title="Клуб", months=6, days=None)]), owner)[1]["id"]

    # The public link of the bot leads to the public page of the club.
    assert update(user + 40, "/start club")["club"] is True
    assert "Закрытый клуб" in page("/join")[1]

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
    start_provider_state(dict(members={}, events=[], messages=[], relay="rejected"))
    due(first["order"])
    wait(lambda: welcome(first["order"]) == "pending:1")
    assert len(messages(user, "rejected")) == 1 and not messages(user)
    patch(relay="delivered")
    due(first["order"])
    wait(lambda: welcome(first["order"]) == "delivered:2")
    assert notify(first) == (200, "OK")
    [greeting] = messages(user)
    assert greeting["text"].startswith("Ты в клубе. Доступ до ") and invited in greeting["text"]
    assert "Добро пожаловать в клуб!" in greeting["text"]
    [invitation] = [b["url"] for b in greeting["buttons"] if b["url"].startswith("https://t.me/+")]
    success = page("/orders/" + first["order"] + "?return=payment", telegram_only)[1]
    assert "Ты в клубе" in success and 'data-invite="' + club in success
    # The invitation admits its owner at once and nobody else.
    submit_join(invitation, user + 41, next(updates), chat)
    assert submit_join(invitation, user, next(updates), chat)
    wait(lambda: provider()["members"].get(chat + ":" + str(user)) == "member")
    assert chat + ":" + str(user + 41) not in provider()["members"]
    assert page("/join", telegram_only)[0] == web + "/club"

    # A member who pays again hears about the new term only.
    again = buy(telegram_only)
    wait(lambda: welcome(again["order"]) == "delivered:1")
    renewal = messages(user)[-1]
    assert renewal["text"].startswith("Клуб оплачен. Доступ до ")
    assert invited not in renewal["text"] and "t.me/+" not in json.dumps(renewal)
    assert len(messages(user)) == 2

    # A buyer by email gets the letter at once and the message after linking Telegram.
    address, by_email = account()
    second = buy(by_email)
    text = wait(lambda: letter(address))
    assert web + "/orders/" + second["order"] in text and "Доступ до " in text
    assert welcome(second["order"]) == "pending:0" and not messages(user + 42)
    link(user + 42, by_email)
    wait(lambda: welcome(second["order"]) == "delivered:1")
    assert invited in messages(user + 42)[0]["text"]

    # A refund before the message leaves nothing to congratulate on.
    _, refunded = account()
    third = buy(refunded)
    assert expect(200, "support", dict(action="refund", connection="test",
                  external_id=third["reference"]), owner)[1]["status"] == "confirmed"
    link(user + 43, refunded)
    wait(lambda: welcome(third["order"]) == "skipped:0")
    assert not messages(user + 43)

    # While Telegram cannot confirm the chat, the message waits, then goes without an invitation.
    patch(offlineChats=[chat])
    waiting = chat_only(user + 44)
    fourth = buy(waiting)
    wait(lambda: sql("SELECT 1 FROM commerce_club_welcomes WHERE order_id=:'id' AND waiting_since IS NOT NULL",
                     id=fourth["order"]) == "1")
    assert welcome(fourth["order"]) == "pending:0" and not messages(user + 44)
    waited(fourth["order"])
    wait(lambda: welcome(fourth["order"]) == "delivered:1")
    [plain] = messages(user + 44)
    assert "можно на главной странице платформы" in plain["text"] and "t.me/+" not in json.dumps(plain)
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
    assert again_member["text"].startswith("Ты в клубе") and "Добро пожаловать" in again_member["text"]
    assert welcome(fifth["order"]) == "unknown:1" and not messages(user + 45)
    assert welcome(sixth["order"]) == "rejected:6"
finally:
    output(*role, "revoke", data=email)

report_passed(
    70,
    "club-welcome.json",
    [
        "После оплаты бот один раз прислал срок, приветствие и личное приглашение. Заявка по нему сразу одобрена.",
        "Повторная оплата дала короткое сообщение без приглашения.",
        "Покупатель по почте получил письмо сразу, сообщение бота – после привязки Telegram.",
        "После возврата сообщение не отправлено. При недоступном чате оно ушло без приглашения.",
        "Недоступный бот не потерял сообщение. Потерянный ответ и шестой отказ повтора не дали.",
        "Вернувшийся после перерыва участник снова получил приветствие.",
    ],
)
