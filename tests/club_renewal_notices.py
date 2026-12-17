"""The active subscription reminder uses verified account channels only."""

import json
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen
from uuid import uuid4

from cabinet_fixture import account, expect, output, sql, status
from identity_fixture import begin, cookie, decide, prefix, start, user
from support_bank_fixture import container
from club_card_refusal import notification, commerce


def run_notice(outcome="delivered"):
    script = """
    import assert from "node:assert/strict";
    const {processRenewalNotice}=await import("./dist/apps/server/modules/commerce/index.js");
    assert.ok(!process.env.TELEGRAM_BOT_ID && !process.env.TELEGRAM_CONFIG_FILE);
    const messages=[];
    globalThis.fetch=async (url,options)=>{
       assert.equal(String(url),"http://telegram:8081/funnel-delivery");
       messages.push(JSON.parse(options.body).delivery);
       return new Response(JSON.stringify(process.argv[2]),{headers:{"X-Telegram-Dispatch":"started"}});
    };
    await processRenewalNotice();
    console.log(JSON.stringify(messages));
    """
    return json.loads(
        output(
            "docker",
            "exec",
            "-i",
            container,
            "node",
            "--input-type=module",
            "-",
            outcome,
            data=script,
        )
    )


def mails(destination):
    with urlopen(status["mailboxUrl"] + "/api/v1/messages", timeout=8) as response:
        return [
            r["Subject"]
            for r in json.load(response)["messages"]
            if any(x["Address"] == destination for x in r["To"])
        ]


def reminders(author, checks):
    proof, token = begin("login")
    assert start(user, token)["purpose"] == "login"
    decide(user, proof)
    chat = cookie(expect(200, prefix + "complete", proof)[0])
    assert expect(200, "account", session=chat)[1]["email"] is None
    address = "receipt-" + uuid4().hex[:8] + "@example.test"
    order, parent, _ = notification(author, chat, "351001", receipt=address)
    assert (
        commerce("orders/" + order + "/club-agreement", chat)["presentation"]["reminder"]["channel"]
        == "telegram"
    )
    sql(
        "UPDATE commerce_club_consents SET next_due=now()+interval '3 days 5 minutes' WHERE parent_attempt=:'a'",
        a=parent,
    )
    assert run_notice() == [] and not commerce("subscription", chat).get("notice")
    sql(
        "UPDATE commerce_club_consents SET next_due=now()+interval '3 days' WHERE parent_attempt=:'a'",
        a=parent,
    )
    with ThreadPoolExecutor(2) as pool:
        sent = sum(list(pool.map(run_notice, ["delivered", "delivered"])), [])
    assert len(sent) == 1 and sent[0]["chat"] == str(user)
    assert address not in str(sent) and "531" in sent[0]["text"] and "Отключить" in sent[0]["text"]
    subscription = commerce("subscription", chat)
    notice = subscription["notice"]
    assert (
        notice["message"] == sent[0]["text"]
        and notice["outcome"] == "delivered"
        and notice["channel"] == "telegram"
    )
    assert not mails(address)
    assert run_notice() == []
    sql(
        "UPDATE commerce_club_consents SET next_due=next_due+interval '1 month' WHERE parent_attempt=:'a'",
        a=parent,
    )
    assert not commerce("subscription", chat).get("notice")
    sql(
        "UPDATE commerce_club_consents SET next_due=now()+interval '1 day' WHERE parent_attempt=:'a'",
        a=parent,
    )
    assert len(run_notice("unknown")) == 1
    assert run_notice() == [] and commerce("subscription", chat)["notice"]["outcome"] == "unknown"
    commerce("subscription/cancel", chat, dict(id=parent))
    assert not commerce("subscription", chat).get("notice")
    assert run_notice() == []
    assert not mails(address)
    checks.append(
        "За три дня до списания два обработчика отправили одно личное сервисное напоминание. Почта для чека писем не получила. При неопределённом ответе уведомление осталось в кабинете без повтора."
    )
    email, buyer = account()
    order, parent, _ = notification(author, buyer, "351002", receipt=address)
    assert (
        commerce("orders/" + order + "/club-agreement", buyer)["presentation"]["reminder"][
            "channel"
        ]
        == "email"
    )
    sql(
        "UPDATE commerce_club_consents SET next_due=now()+interval '3 days' WHERE parent_attempt=:'a'",
        a=parent,
    )
    assert run_notice() == [] and run_notice() == []
    assert commerce("subscription", buyer)["notice"]["outcome"] == "delivered"
    assert mails(email).count("Скоро продление клуба") == 1 and not mails(address)
    checks.append(
        "Проверено доставленное письмо на подтверждённую почту кабинета и независимость от другого адреса чека."
    )
