"""Run sales windows, the waitlist and their messages. The author works through MCP alone.

People, the bank and Telegram are synthetic. `elapse` moves the stored plan into the past
instead of waiting, so every step sees the time it would see in real sales."""

import asyncio
from datetime import datetime, timedelta, timezone
import json
import re
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4
from zoneinfo import ZoneInfo

from author_parity import request
from author_tls import connect, installation_server, setup as client_key
from cabinet_fixture import account, api, expect, output, sql, web
from club_terms_fixture import agree, configure_club
from controlled_evidence import report_passed
from identity_fixture import update, user
from support_bank_fixture import attempt, container, notify, order_row, setup, wait

setup()
email, author = account()
role = ["docker", "exec", "-i", container, "node", "dist/apps/server/author.js"]
zone = ZoneInfo("Asia/Yekaterinburg")
waitlist = "commerce/club-waitlist"
price = 32000
tariff = str(uuid4())
checks = []
# Chats of the bot. The author has their own.
first, second, silent, gone, owner_chat, quiet, again, bought, barred = range(user, user + 9)
trial_id = str(uuid4())


def in_api(script, *args, data=None, env=()):
    flags = [item for name in env for item in ("-e", name)]
    command = ["docker", "exec", "-i", *flags, container, "node", "--input-type=module", "-"]
    return json.loads(output(*command, *args, data=script))


def drain(outcome="delivered", *, unauthorized=False):
    """Send everything due through a controlled Telegram and return it."""
    script = """
import assert from "node:assert/strict";
import {dispatchWindowNotice} from "./dist/apps/server/modules/commerce/index.js";
import {stoppedBot} from "./dist/apps/server/modules/funnels/index.js";
assert.ok(!process.env.TELEGRAM_BOT_ID && !process.env.TELEGRAM_CONFIG_FILE);
const sent = [];
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "http://telegram:8081/funnel-delivery");
  sent.push(JSON.parse(options.body).delivery);
  if (process.argv[2] === "down")
    throw new TypeError("fetch failed", {cause: Object.assign(new Error(), {code: "ECONNREFUSED"})});
  if (process.argv[2] === "lost") throw new Error("Connection lost");
  return new Response(JSON.stringify(process.argv[2]), {headers: {"X-Telegram-Dispatch": "started"}});
};
for (let i = 0; await dispatchWindowNotice(stoppedBot); i++) assert.ok(i < 40);
console.log(JSON.stringify(sent));
process.exit();
"""
    return in_api(script, outcome, env=["CLUB_SALES_AUTHORIZED="] if unauthorized else ())


def elapse(**span):
    """Everything planned or recorded happened this much earlier."""
    sql(
        """DO $$ DECLARE w record; BEGIN
 FOR w IN SELECT id FROM commerce_club_windows ORDER BY starts_at LOOP
  UPDATE commerce_club_windows SET starts_at=starts_at-interval 'SPAN',ends_at=ends_at-interval 'SPAN',
   early_at=early_at-interval 'SPAN' WHERE id=w.id;
 END LOOP; END $$;
 UPDATE commerce_club_enrollment SET changed_at=changed_at-interval 'SPAN';
 UPDATE commerce_club_waitlist SET joined_at=joined_at-interval 'SPAN',consented_at=consented_at-interval 'SPAN',
  resumed_at=resumed_at-interval 'SPAN';
 UPDATE commerce_club_waitlist_past SET joined_at=joined_at-interval 'SPAN',left_at=left_at-interval 'SPAN';
 UPDATE commerce_club_notices SET claimed_at=claimed_at-interval 'SPAN',retry_at=retry_at-interval 'SPAN';
 UPDATE funnels.contact SET subscribed_at=subscribed_at-interval 'SPAN',unsubscribed_at=unsubscribed_at-interval 'SPAN';
 UPDATE commerce_attempts SET created_at=created_at-interval 'SPAN';
 UPDATE commerce_purchases SET paid_at=paid_at-interval 'SPAN';""".replace(
            "SPAN", f"{int(timedelta(**span).total_seconds())} seconds"
        )
    )


def answer(person):
    """The next message of the bot to this person."""
    while True:
        job = json.loads(
            output("docker", "exec", container, "node", "dist/apps/telegram/controlled.js", "tick")
        )
        assert job.get("kind") != "idle", "The bot has not answered"
        if job["chat"] == str(person):
            return job


def chat(person, text=None, button=None):
    """Write to the bot, or press a button of its message. Returns the answer."""
    data = button and ":".join(
        ["w", button["step"], str(button.get("edition", "")), button.get("source", "")]
    )
    assert update(person, data or text, callback=bool(data))["kind"] == "queued"
    return answer(person)


def link_chat(address, person):
    """The stored link is what confirming a chat in the cabinet ends with."""
    sql(
        """INSERT INTO identity.telegram_link(account_id,telegram_id,bot)
           SELECT id,:'chat','controlled' FROM identity."user" WHERE email=:'email'""",
        chat=person,
        email=address,
    )


def local(when):
    return when.astimezone(zone).strftime("%Y-%m-%dT%H:%M")


def near(clock, when):
    return abs(datetime.fromisoformat(clock["utc"]) - when) < timedelta(minutes=2)


def page(route, buyer):
    with urlopen(Request(web + route, headers={"Cookie": buyer}), timeout=10) as reply:
        return reply.read().decode()


def offered(buyer):
    offers = expect(200, f"commerce/offers/{tariff}?enrollment=1", session=buyer)[1]["offers"]
    return bool(offers[0]["methods"])


def order(buyer, code=200):
    key = str(uuid4())
    expect(code, "commerce/orders", dict(id=key, offer=tariff), buyer)
    return key


def chats(sent):
    return sorted(int(message["chat"]) for message in sent)


def register(srv, state, name, grants):
    registration = dict(
        state["endpoint"],
        accountId=state["accountId"],
        action="register",
        fingerprint=client_key(srv, state["endpoint"], name),
        grants=grants,
    )
    expect(200, "delegation/profiles", registration, author)


class Agent:
    """A client with its own rights. A change names the revision it was decided on."""

    def __init__(self, session):
        self.session = session

    async def ask(self, action, **fields):
        return await request(self.session, "enrollment", action, **fields)

    async def state(self):
        return await self.ask("state")

    async def change(self, action, **fields):
        fields.setdefault("revision", (await self.state())["revision"])
        return await self.ask(action, **fields)

    async def window(self, title):
        return next(w for w in (await self.state())["windows"] if w["title"] == title)


async def begin(reader, planner):
    start = await reader.state()
    assert start["windows"] == [] and start["mode"] == start["effective"] == "open"
    assert start["payment"]["authorized"] and start["list"]["waiting"] == 0
    assert drain() == []
    await reader.change("close", error="permission_required")
    await planner.change("close", revision=start["revision"] + 5, error="stale_revision")
    closed = await planner.change("close")
    assert closed["effective"] == "waitlist" and not closed["payment"]["open"]
    await planner.change("setTimeZone", timeZone=str(zone))
    state = await planner.change("setInvitation", text="Клуб с практикой. Продажи откроются позже.")
    assert state["timeZone"] == str(zone) and state["revision"] == start["revision"] + 3
    checks.append(
        "Режим сам не меняется. Чтение не даёт менять набор, старая версия отклонена."
    )


async def join(reader):
    """Whoever joins gets the messages until /stop. One has both a chat and a cabinet."""
    url = (await reader.ask("link", source="video"))["url"]
    text = "/start " + parse_qs(urlparse(url).query)["start"][0]
    invitation = chat(first, text)
    assert "Продажи откроются позже" in invitation["text"] and "соглашаешься" in invitation["text"]
    assert (await reader.state())["list"]["waiting"] == 0, "Opening a link takes no place"
    for _ in range(2):
        joined = chat(first, button=invitation["waitlist"])
        assert joined["waitlist"]["step"] == "leave"
    assert (await reader.state())["list"] == dict(waiting=1, stopped=0)
    left = chat(first, button=joined["waitlist"])
    assert left["waitlist"]["step"] == "show" and (await reader.state())["list"]["waiting"] == 0
    chat(first, button=invitation["waitlist"])

    # The place of the chat and the one of the cabinet become one.
    chat(second, button=chat(second, "/start w_post")["waitlist"])
    address, buyer = account()
    revision = (await reader.state())["revision"]
    expect(200, waitlist, dict(action="join", revision=revision), buyer)
    assert (await reader.state())["list"] == dict(waiting=3, stopped=0)
    link_chat(address, second)
    assert (await reader.state())["list"] == dict(waiting=2, stopped=0)

    # A page of the previous release names no edition of the notice. The place is the same.
    silent_address, silent_buyer = account()
    link_chat(silent_address, silent)
    expect(200, waitlist, dict(action="join", revision=revision), silent_buyer)
    chat(gone, button=chat(gone, "/waitlist")["waitlist"])
    assert "Рассылка отключена" in chat(gone, "/stop")["text"]
    assert (await reader.state())["list"] == dict(waiting=4, stopped=1)
    assert "отключены командой /stop" in chat(gone, "/waitlist")["text"]
    update(gone, "/subscribe")
    assert (await reader.state())["list"]["stopped"] == 0, "/subscribe returns every message"
    assert sql(
        "SELECT resumed_at>consented_at FROM commerce_club_waitlist WHERE account_id=:'id'", id=f"bot:{gone}"
    ) == "t", "The consent keeps its own date"
    chat(gone, "/stop")
    assert (await reader.state())["list"] == dict(waiting=4, stopped=1)

    people = (await reader.ask("people"))["rows"]
    assert len(people) == 4
    by_chat = {row["person"]["telegram"]: row for row in people}
    assert by_chat[str(first)]["source"] == "video" and by_chat[str(first)]["via"] == "bot"
    assert by_chat[str(second)]["person"]["email"] == address
    assert by_chat[str(second)]["source"] == "post"
    assert by_chat[str(gone)]["reach"] == "left" and by_chat[str(silent)]["reach"] == "yes"
    checks.append(
        "Вступление по метке, повтор, выход, объединение с кабинетом, отказ от сообщений."
    )
    return buyer


async def funnels(session):
    """The list as a segment of a broadcast, a condition and a button of a funnel."""

    async def ask(action, **fields):
        return await request(session, "funnel", action, **fields)

    key = str(uuid4())
    draft = dict(
        title="Письмо листу",
        body=dict(text="Новости для листа"),
        target=dict(kind="broadcast", recipients="all", waitlist=True),
        sendAt=None,
    )
    saved = await ask("compose", id=key, expectedRevision=0, draft=draft)
    review = await ask("review", id=key, expectedRevision=saved["revision"])
    assert review["approval"]["audience"] == 2, "A broadcast goes to those who started the bot and have not sent /stop"

    steps = [
        dict(
            id="ask",
            text="Проверим лист",
            delaySeconds=0,
            branch=dict(kind="waiting", target="club", yes="inside", no="outside"),
        ),
        dict(id="inside", text="Ты уже в листе", delaySeconds=0),
        dict(id="outside", text="Позвать тебя?", delaySeconds=0, waitlist=dict(label="Записаться")),
    ]
    content = dict(title="Памятка", content="Свет")
    chain = dict(title="Лист", material=content, first="ask", steps=steps)
    saved = await ask("save", slug="waiting", expectedRevision=0, draft=chain)
    version = await ask("publish", slug="waiting", expectedRevision=saved["revision"])
    await ask("entry", source="waiting", versionId=version["versionId"])
    stranger = user + 50
    for person, expected in ((first, "Ты уже в листе"), (stranger, "Позвать тебя?")):
        chat(person, "/start f_waiting")
        assert answer(person)["text"] == "Проверим лист"
        last = answer(person)
        assert last["text"] == expected
    invitation = chat(stranger, button=last["waitlist"])
    assert invitation["waitlist"]["step"] == "join" and "соглашаешься" in invitation["text"]
    checks.append("Лист как сегмент рассылки, условие и кнопка цепочки.")


def message(key, origin, minutes, text, button=None, enabled=True):
    return dict(
        key=key,
        enabled=enabled,
        when={"from": origin, "minutes": minutes},
        text=text,
        button=button,
    )


async def plan(planner, sender, reader):
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    starts = now + timedelta(days=2)
    ends = starts + timedelta(days=3)
    dates = dict(
        title="Зима",
        startsAt=local(starts),
        endsAt=local(ends),
        earlyAt=local(starts - timedelta(hours=6)),
    )
    state = await planner.change("schedule", **dates)
    winter = state["windows"][0]
    assert near(winter["startsAt"], starts) and winter["startsAt"]["local"] == local(starts).replace("T", " ")
    await planner.change("schedule", **dict(dates, title="Поверх"), error="windows_overlap")
    await planner.change(
        "schedule", title="Весна", startsAt=local(ends), endsAt=local(ends + timedelta(days=2)), after="closed"
    )

    key = winter["id"]
    messages = [
        message("early", "early", 0, "Ранний доступ до {start}.", dict(label="Выбрать", offer=tariff)),
        message("open", "start", 0, "Продажи открыты до {end}.", dict(label="В клуб")),
        message("later", "start", 60, "Напоминание.", enabled=False),
        message("closing", "end", -120, "Скоро закроем.", dict(label="В клуб")),
    ]
    await reader.ask("saveMessages", window=key, expectedRevision=0, messages=messages, error="permission_required")
    await planner.ask("saveMessages", window=key, expectedRevision=0, messages=messages)
    await planner.ask("saveMessages", window=key, expectedRevision=0, messages=messages, error="stale_revision")
    chosen = dict(window=key, expectedRevision=1)
    trial = dict(chosen, operationId=trial_id)
    await planner.ask("testMessages", **trial, error="owner_telegram_required")
    link_chat(email, owner_chat)
    tried = await planner.ask("testMessages", **trial)
    # The light stand has no bot, so nothing has gone. A repeat of the operation sends nothing.
    assert {m["outcome"] for m in tried["messages"]} == {"rejected"} and len(tried["messages"]) == 4
    assert await planner.ask("testMessages", **trial) == tried
    await planner.ask("reviewMessages", **chosen, error="permission_required")
    review = await sender.ask("reviewMessages", **chosen)
    assert review["audience"] == dict(
        waiting=4, receive=3, stopped=1, withoutTelegram=0, members=0
    )
    assert [m["sending"] for m in review["messages"]] == ["scheduled", "scheduled", "never", "scheduled"]
    assert [m["recipients"] for m in review["messages"]] == [3, 3, 0, 3]
    assert review["warnings"] == [] and "Зима" not in review["messages"][0]["text"]
    confirm = dict(chosen, token=review["token"], confirmed=True)
    await planner.ask("confirmMessages", **confirm, error="permission_required")
    await sender.ask("confirmMessages", **dict(confirm, token=str(uuid4())), error="stale_review")
    assert (await reader.window("Зима"))["messages"]["state"] == "draft"
    for _ in range(2):
        await sender.ask("confirmMessages", **confirm)
    assert (await reader.window("Зима"))["messages"]["state"] == "approved" and drain() == []
    checks.append(
        "Местное время сохранено в UTC, пересечение отклонено. Без права и подтверждения отправки нет."
    )

    # Moving a window moves its messages. It moves a confirmed delivery, so it needs that right.
    moved = dict(
        window=key,
        startsAt=local(starts + timedelta(hours=12)),
        earlyAt=local(starts + timedelta(hours=6)),
    )
    await planner.change("change", **moved, error="permission_required")
    after = await sender.change("change", **moved)
    early = next(w for w in after["windows"] if w["id"] == key)["messages"]["items"][0]
    assert near(early["at"], starts + timedelta(hours=6))
    return key


async def early_access(reader, buyer):
    address, newcomer = account()
    elapse(days=2, minutes=1)
    assert drain() == [], "The first time of the message has passed, the new one has not come"
    assert not offered(buyer) and not offered(newcomer)
    elapse(hours=6)
    assert (await reader.window("Зима"))["status"] == "early"
    assert (await reader.state())["effective"] == "waitlist"
    assert offered(buyer) and not offered(newcomer)
    order(newcomer, 409)
    late = dict(action="join", revision=(await reader.state())["revision"])
    expect(200, waitlist, late, newcomer)
    assert not offered(newcomer), "A place taken after the start gives no early access"

    assert drain(unauthorized=True) == []
    assert chats(drain("down")) == [first, second, silent] and drain() == []
    elapse(minutes=2)
    refused = drain("rejected")
    assert chats(refused) == [first, second, silent] and drain() == []
    waiting = (await reader.window("Зима"))["messages"]["items"][0]["outcomes"]
    assert waiting["waiting"] == 3 and waiting["rejected"] == 0
    elapse(minutes=11)
    received = drain()
    assert chats(received) == [first, second, silent] and drain() == []
    assert "/offers/" + tariff in received[0]["text"], received[0]["text"]
    assert "GMT+5" in received[0]["text"] or "UTC+5" in received[0]["text"]
    follow = next(m["text"] for m in received if m["chat"] == str(second))
    link = urlparse(re.search(r"http://\S+", follow).group())
    assert "data-offer=" in page(link.path + "?" + link.query, buyer)

    key = order(buyer)
    payment = attempt(buyer, key, price, "test")
    assert notify(payment) == (200, "OK")
    wait(lambda: order_row(buyer, key)["issued"])
    assert (await reader.state())["list"]["waiting"] == 4
    checks.append(
        "Перенос окна перенёс сообщения. Ранний доступ у записавшихся раньше. Перезапуск бота и отказ Telegram повторены без дублей."
    )
    return address, newcomer


async def opening(planner, reader, buyer, newcomer):
    elapse(hours=6)
    assert (await reader.state())["effective"] == "open" and offered(newcomer)
    assert chats(drain("lost")) == [first, silent], "The buyer is a member, another has sent /stop"
    elapse(minutes=30)
    assert drain() == [], "A lost answer is never sent again"
    # A personal link sells without the window, so its purchase is not a result of the window.
    product = dict(kind="club", months=1, recurring=False)
    link = expect(
        200, "commerce/personal-links", dict(id=str(uuid4()), product=product, amount=price), author
    )[1]["id"]
    guest, key = account()[1], str(uuid4())
    expect(200, "commerce/orders", dict(id=key, offer=link), guest)
    assert notify(attempt(guest, key, price, "test")) == (200, "OK")
    pending = order(newcomer)
    payment = attempt(newcomer, pending, price, "test")
    unpaid = account()[1]
    waiting_order = order(unpaid)
    state = await planner.change("close")
    winter = next(w for w in state["windows"] if w["title"] == "Зима")
    assert winter["status"] == "ended" and state["effective"] == "waitlist"
    assert not offered(unpaid)
    expect(409, "commerce/attempts", agree(unpaid, dict(order=waiting_order, connection="test")), unpaid)
    assert notify(payment) == (200, "OK")
    wait(lambda: order_row(newcomer, pending)["issued"])
    elapse(days=1)
    assert drain() == [], "Closing cancels what has not been sent"

    result = (await reader.ask("statistics", window=winter["id"]))["windows"][0]
    assert {k: result[k] for k in ("waited", "received", "opened", "bought", "boughtAll")} == dict(
        waited=4, received=3, opened=1, bought=1, boughtAll=2
    ), result
    everyone = {k: (await reader.ask("people", filter=k))["found"] for k in ("bought", "received", "waiting")}
    assert everyone == dict(bought=2, received=3, waiting=3), everyone
    checks.append(
        "Потерянный ответ не повторён. Закрытие отменило сообщения и новые оплаты, начатая завершилась. Итоги сошлись."
    )


async def second_window(planner, sender, reader):
    spring = await reader.window("Весна")
    assert spring["status"] == "planned"
    soon = datetime.now(timezone.utc) + timedelta(hours=2)
    await planner.change("change", window=spring["id"], startsAt=soon.isoformat(timespec="minutes"))
    texts = [message("open", "start", 0, "Весна.")]
    await planner.ask("saveMessages", window=spring["id"], expectedRevision=0, messages=texts)
    chosen = dict(window=spring["id"], expectedRevision=1)
    token = (await sender.ask("reviewMessages", **chosen))["token"]
    await sender.ask("confirmMessages", **chosen, token=token, confirmed=True)
    await sender.ask("cancelMessages", **chosen)
    elapse(hours=2, minutes=1)
    assert (await reader.state())["effective"] == "open" and drain() == []
    token = (await sender.ask("reviewMessages", **chosen))["token"]
    await sender.ask("confirmMessages", **chosen, token=token, confirmed=True)
    assert chats(drain()) == [first, silent] and drain() == []
    until = datetime.now(timezone.utc) + timedelta(days=9)
    extended = await sender.change("change", window=spring["id"], endsAt=local(until))
    assert near(next(w for w in extended["windows"] if w["title"] == "Весна")["endsAt"], until)
    assert extended["next"]["mode"] == "closed"
    elapse(days=9, minutes=1)
    ended = await reader.state()
    assert ended["effective"] == "closed" and ended["next"] is None
    answer = chat(gone + 100, "/waitlist")
    assert "закрыт" in answer["text"] and "waitlist" not in answer
    checks.append("Второе окно с продлением и отзывом плана. После него выбранный режим.")

    now = datetime.now(timezone.utc)
    await planner.change("open", title="Сразу", endsAt=local(now + timedelta(days=1)))
    planned = await planner.change(
        "schedule",
        title="Лишнее",
        startsAt=local(now + timedelta(days=3)),
        endsAt=local(now + timedelta(days=4)),
    )
    extra = next(w for w in planned["windows"] if w["title"] == "Лишнее")
    cancelled = await planner.change("cancel", window=extra["id"])
    assert next(w for w in cancelled["windows"] if w["title"] == "Лишнее")["status"] == "cancelled"
    # Sales without windows or a list: open until the author decides otherwise.
    simple = await planner.change("disableWindows", mode="open")
    assert simple["mode"] == simple["effective"] == "open" and simple["next"] is None
    assert not any(w["status"] in ("planned", "early", "open") for w in simple["windows"])
    assert offered(account()[1]) and simple["list"]["waiting"] == 3 and drain() == []
    checks.append("Окно сразу, отмена будущего, продажи без окон и листа.")


async def edges(planner, sender, reader, member):
    """The old schedule, a preview, people whose chat became known late."""
    now = datetime.now(timezone.utc)
    before = await reader.state()
    dates = dict(startsAt=local(now + timedelta(days=5)), endsAt=local(now + timedelta(days=6)))
    seen = await planner.change("schedule", title="Проба", preview=True, **dates)
    assert any(w["title"] == "Проба" for w in seen["windows"])
    after = await reader.state()
    assert after["revision"] == before["revision"] and after["windows"] == before["windows"]

    span = dict(
        mode="open",
        startsAt=(now + timedelta(hours=3)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        endsAt=(now + timedelta(hours=5)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    )
    settings = dict(mode="waitlist", window=span, revision=before["revision"])
    expect(200, "commerce/club-enrollment", settings, author)
    key = (await reader.window("Расписание"))["id"]
    await planner.ask("saveMessages", window=key, expectedRevision=0, messages=[message("open", "start", 0, "Снова.")])
    state = await reader.state()
    settings["revision"] = state["revision"]
    refused = expect(409, "commerce/club-enrollment", settings, author)[1]
    assert refused["error"] == "windows_planned", refused

    # Agreed on the site, then stopped the bot before the chat was linked to the cabinet.
    quiet_address, quiet_buyer = account()
    place = dict(action="join", revision=state["revision"], notices=1)
    expect(200, waitlist, place, quiet_buyer)
    assert "Рассылка отключена" in chat(quiet, "/stop")["text"]
    link_chat(quiet_address, quiet)
    # The same, but agreed again in the bot. The later consent counts, the place is one.
    again_address, again_buyer = account()
    expect(200, waitlist, place, again_buyer)
    chat(again, "/stop")
    chat(again, button=chat(again, "/waitlist")["waitlist"])
    link_chat(again_address, again)
    # Stopped the bot, then took a place on a page without the text about the messages.
    barred_address, barred_buyer = account()
    chat(barred, "/stop")
    link_chat(barred_address, barred)
    expect(200, waitlist, dict(action="join", revision=state["revision"]), barred_buyer)
    # Joined in the bot, then linked the cabinet that had bought already.
    chat(bought, button=chat(bought, "/waitlist")["waitlist"])
    link_chat(member, bought)
    in_api("""import {releaseWaitingMembers} from "./dist/apps/server/modules/commerce/index.js";
await releaseWaitingMembers();
console.log("null");
process.exit();
""")
    assert (await reader.state())["list"] == dict(waiting=6, stopped=1)

    chosen = dict(window=key, expectedRevision=1)
    await planner.ask("testMessages", **chosen, operationId=trial_id, error="operation_conflict")
    review = await sender.ask("reviewMessages", **chosen)
    assert review["audience"]["receive"] == review["messages"][0]["recipients"] == 5
    await sender.ask("confirmMessages", **chosen, token=review["token"], confirmed=True)
    await planner.change("setTimeZone", timeZone="Europe/Moscow", error="permission_required")
    elapse(hours=3, minutes=1)
    assert chats(drain()) == [first, silent, again]
    assert (await reader.state())["list"]["stopped"] == 3, "Two chats had refused messages"
    update(gone, "/subscribe")
    assert (await reader.state())["list"]["stopped"] == 2
    assert drain() == [], "The time of this message passed before the return"

    # Early access may begin in the minute in which the previous window ended.
    await planner.change("close")
    now = datetime.now(timezone.utc)
    dates = dict(startsAt=local(now + timedelta(hours=2)), endsAt=local(now + timedelta(hours=4)))
    await planner.change("schedule", title="Следом", earlyAt=local(now), **dates)
    follow = await reader.window("Следом")
    assert follow["status"] == "early"
    # The start of early access is shown to the minute. Sent back, it must not let others in.
    shown = follow["earlyAt"]["local"].replace(" ", "T")
    await planner.change("change", window=follow["id"], title="Следом", earlyAt=shown)
    assert (await reader.window("Следом"))["earlyAt"] == follow["earlyAt"]
    await planner.change("disableWindows", mode="open")
    checks.append(
        "Предпросмотр ничего не меняет. Прежнее расписание стало окном. Отказ от сообщений до привязки учтён, участник покинул лист."
    )


def without_permission():
    """The same installation without the permission of the owner for payments."""
    script = """import {handleCommerce} from "./dist/apps/server/modules/commerce/index.js";
const reply = await handleCommerce(new Request("http://localhost/api/v1/commerce/club-windows", {
  method: "POST", headers: {cookie: process.argv[2], "content-type": "application/json"},
  body: JSON.stringify({action: "state"})}), async () => null, async () => []);
console.log(JSON.stringify(await reply.json()));
process.exit();
"""
    view = in_api(script, author, env=["CLUB_SALES_AUTHORIZED="])
    assert view["mode"] == "open" and view["effective"] == "closed"
    assert view["payment"]["authorized"] is view["payment"]["open"] is False
    assert "CLUB_SALES_AUTHORIZED" in view["payment"]["explanation"]
    checks.append("Без разрешения владельца видна причина, оплаты и сообщений нет.")


def cabinet(student):
    html = page("/author/waitlist", author)
    assert "Зима" in html and "Весна" in html and "Лишнее" in html
    assert api("commerce/club-windows", dict(action="state"), student)[0] == 403
    assert api("commerce/club-windows", dict(action="state"))[0] == 401
    checks.append("Кабинет показывает то же. Ученику и гостю закрыто.")


async def run(srv):
    state = expect(200, "delegation/profiles", session=author)[1]
    register(srv, state, "reader", ["read", "analytics"])
    register(srv, state, "planner", ["read", "draft", "sales", "trial"])
    register(srv, state, "sender", ["read", "sales", "send"])
    register(srv, state, "editor", ["read", "draft", "publish", "send"])
    async with (
        connect(srv, "reader") as one,
        connect(srv, "planner") as two,
        connect(srv, "sender") as three,
        connect(srv, "editor") as editor,
    ):
        reader, planner, sender = Agent(one), Agent(two), Agent(three)
        await begin(reader, planner)
        buyer = await join(reader)
        await funnels(editor)
        await plan(planner, sender, reader)
        member, newcomer = await early_access(reader, buyer)
        await opening(planner, reader, buyer, newcomer)
        await second_window(planner, sender, reader)
        await edges(planner, sender, reader, member)
    without_permission()
    cabinet(buyer)


output(*role, "grant", data=email)
try:
    configure_club(author)
    expect(
        200,
        "commerce/tariffs",
        dict(id=tariff, months=1, recurring=False, amount=price, notify=False),
        author,
    )
    with installation_server() as srv:
        asyncio.run(run(srv))
    report_passed(271, "club-windows.json", checks)
finally:
    output(*role, "revoke", data=email)
