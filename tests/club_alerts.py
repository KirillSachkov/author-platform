"""Transactional delivery on the isolated bank and controlled Telegram relay."""

import json
from datetime import date, timedelta
from uuid import uuid4

from cabinet_fixture import account, output, sql
from club_card_refusal import commerce, notification
from identity_fixture import begin, cookie, decide, expect, prefix, start, user
from club_renewal_notices import mails
from support_bank_fixture import container


def purchase_recipient(author, checks):
    old, buyer = account()
    updated = "restored-" + uuid4().hex + "@example.test"
    receipt = "fiscal-" + uuid4().hex + "@example.test"
    order, _, _ = notification(author, buyer, "359001", receipt=receipt)
    # Recovery completed while the delivery worker was offline.
    sql(
        """UPDATE identity."user" SET email=:'new',"emailVerified"=true
            WHERE id=(SELECT account_id FROM commerce_orders WHERE id=:'id');
           UPDATE commerce_purchases SET mail_after='epoch' WHERE order_id=:'id'""",
        new=updated,
        id=order,
    )
    output(
        "docker", "exec", container, "node", "--input-type=module", "-e",
        """const {processPurchases}=await import('./dist/apps/server/purchases.js');
           await processPurchases()""",
    )
    assert "Добро пожаловать в клуб" in mails(updated), "Письмо не пришло на актуальный адрес"
    assert "Добро пожаловать в клуб" not in mails(old) and not mails(receipt)
    assert sql("SELECT receipt_contact FROM commerce_orders WHERE id=:'id'", id=order) == receipt
    checks.append("Почта обновлена.")


def dispatch_club(reject=(), outcome="delivered"):
    script = """
    import assert from "node:assert/strict";
    const {mailClub}=await import("./dist/apps/server/modules/commerce/adapters/renewals.js");
    assert.ok(!process.env.TELEGRAM_BOT_ID && !process.env.TELEGRAM_CONFIG_FILE);
    const messages=[];
    const reject=JSON.parse(process.argv[2]);
    globalThis.fetch=async (url,options)=>{
       assert.equal(String(url),"http://telegram:8081/funnel-delivery");
       const {chat,text}=JSON.parse(options.body).delivery;
       messages.push([chat,text]);
       return new Response(JSON.stringify(process.argv[3]),{headers:{"X-Telegram-Dispatch":"started"}});
    };
    for(let i=0;i<8;i++){
        await mailClub(async (address,{subject,parts})=>{
            messages.push([address,[subject,...parts.filter((part)=>typeof part==="string")].join(" ")]);
            if (reject.includes(address)) throw new Error("Recipient unavailable");
        });
    }
    console.log(JSON.stringify(messages));
    """
    return json.loads(output(
        "docker","exec","-i",container,"node","--input-type=module","-",
        json.dumps(reject),outcome,data=script,
    ))


def chat_only(sender):
    proof, token = begin("login")
    assert start(sender, token)["purpose"] == "login"
    decide(sender, proof)
    return cookie(expect(200, prefix + "complete", proof)[0])


def expires_soon(order):
    # A 22:00 UTC expiry belongs to the following calendar day in Moscow.
    midnight = sql("""SELECT ((now() AT TIME ZONE 'UTC')::date + 1)::text""")
    sql("""UPDATE commerce_club_reminders SET expires_at=(:'day' || ' 22:00+00')::timestamptz
        WHERE order_id=:'o'""", day=midnight, o=order)
    return date.fromisoformat(midnight) + timedelta(days=1)


def telegram_alerts(author, checks):
    receipt = "fiscal-" + uuid4().hex + "@example.test"
    chat = chat_only(user + 21)
    order, parent, _ = notification(author, chat, "359002", receipt=receipt)
    commerce("subscription/cancel", chat, dict(id=parent))
    day = expires_soon(order)
    other = chat_only(user + 22)
    _, failed, _ = notification(author, other, "359003", receipt=receipt)
    sql("""UPDATE commerce_club_consents SET state='declined',stopped_at=now()
           WHERE parent_attempt=:'id'""", id=failed)
    sent = dispatch_club(outcome="unknown")
    expiry = [text for to,text in sent if to == str(user + 21)]
    decline = [text for to,text in sent if to == str(user + 22)]
    assert len(expiry) == 1 and f"до {day.day} " in expiry[0], sent
    assert len(decline) == 1 and "отклонил" in decline[0], sent
    # A form whose time ran out was not refused by the bank.
    late = chat_only(user + 23)
    _, over, _ = notification(author, late, "359006", receipt=receipt)
    sql("""BEGIN;
        UPDATE commerce_attempts SET status='failed',expired=true WHERE id=:'id';
        UPDATE commerce_club_consents SET state='declined',stopped_at=now() WHERE parent_attempt=:'id';
        COMMIT;""", id=over)
    told = [text for to,text in dispatch_club() if to == str(user + 23)]
    assert len(told) == 1 and "Время на оплату вышло" in told[0] and "отклонил" not in told[0], told
    assert not dispatch_club() and receipt not in str(sent)
    checks.append("Срок и отказ в боте.")


def independent_delivery(author, checks):
    unavailable, blocked = account()
    current, buyer = account()
    first_order, first, _ = notification(author, blocked, "359004")
    second_order, second, _ = notification(author, buyer, "359005")
    sql("""UPDATE commerce_club_consents SET state='declined',
          stopped_at=CASE WHEN parent_attempt=:'first' THEN now()-interval '10 minutes' ELSE now() END
          WHERE parent_attempt IN (:'first',:'second')""", first=first,second=second)
    changed = "current-" + uuid4().hex + "@example.test"
    sql("""UPDATE identity."user" SET email=:'new' WHERE email=:'old'""",new=changed,old=current)
    sent = dispatch_club([unavailable])
    assert [to for to,text in sent if to in {changed,current,unavailable}] == [unavailable,changed], sent
    assert "отклонил" in next(text for to,text in sent if to == changed)
    expires_soon(second_order)
    sql("""UPDATE commerce_club_reminders SET expires_at=now()+interval '1 hour'
           WHERE order_id=:'o'""", o=first_order)
    sent = dispatch_club([unavailable])
    assert [to for to, text in sent] == [unavailable, changed], sent
    assert "заканчивается" in sent[1][1]
    checks.append("Сбой изолирован.")
