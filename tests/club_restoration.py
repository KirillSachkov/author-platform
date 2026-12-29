"""A signed renewal refusal and a separate, manually authorized checkout."""

from uuid import uuid4
import json

from club_pending import check_locked
from stand_lock import hold_lock
from club_sales_browser import check_private_checkout
from club_terms_fixture import agree, edition
from cabinet_fixture import account, expect, output, sql
from support_bank_fixture import container, notify

amount = 41002  # The controlled bank rejects only automated charges of this amount.
regular = 59800


def call(path, buyer, body=None, code=200):
    return expect(code, "commerce/" + path, body, buyer)[1]


def renewals():
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        """
      const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');
      await processRenewal();
    """,
    )


def settled(attempt):
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        """
      const d=await import('./dist/apps/server/modules/commerce/adapters/database.js');
      const bank=await import('./dist/apps/server/modules/commerce/adapters/bank.js');
      await d.observeAttempt(process.argv[1],async a=>{
        const result=await bank.reconcile(a,d.rememberReferences);
        if(!result || result==="missing") throw Error("missing settlement");
        await d.recordReconciliation(a,result.states,result.retry,result.unavailable);
      });
    """,
        attempt,
    )


def prepare(tariff, order, cancel=False, price=amount, regular_price=regular):
    _, buyer = account()
    offered = tariff(
        6, amount=price, recurring=True, discount=dict(regularAmount=regular_price, periods=2)
    )
    scheduled = call("offers/" + offered, buyer)["offers"][0]["nextDate"]
    oid = order(buyer, offered)
    consent = dict(mode="recurring-card", offer=offered, amount=price, nextDate=scheduled)
    parent, reference = call(
        "attempts", buyer, agree(buyer, dict(order=oid, connection="tbank", consent=consent))
    )["url"].split("/")[-2:]
    body = dict(order=oid, attempt=parent, reference=reference, amount=price, connection="tbank")
    assert notify(body, RebillId=reference) == (200, "OK")
    # A webhook sets the paid fact and schedules a separate CheckOrder.
    settled(parent)
    assert (
        sql("SELECT status,recheck_order FROM commerce_attempts WHERE id=:'p'", p=parent)
        == "paid|f"
    )
    assert call("subscription", buyer)["state"] == "active"
    if cancel:
        call("subscription/cancel", buyer, dict(id=parent))
    # Advance only this synthetic agreement and its paid period.
    sql(
        """BEGIN;
       UPDATE access_club_periods SET paid_at=now()-interval '6 months 1 hour' WHERE purchase_id=:'o';
       UPDATE access_purchase_rights SET expires_at=now()-interval '1 hour',starts_at=now()-interval '6 months 1 hour' WHERE purchase_id=:'o';
       UPDATE commerce_club_consents SET next_due=now()-interval '1 hour' WHERE parent_attempt=:'p';
       COMMIT;""",
        o=oid,
        p=parent,
    )
    return buyer, parent, offered


def restorable(buyer):
    return call("club-restoration", buyer)


def preserve_retry(buyer, purchase, consent, renewal):
    # A gift moved the previous period before it was sent to the bank.
    abandoned = sql(
        """WITH abandoned AS (
      INSERT INTO commerce_orders (id,account_id,email,receipt_contact,offer_id,title,amount,currency,parts)
      SELECT gen_random_uuid(),o.account_id,o.email,o.receipt_contact,o.offer_id,o.title,o.amount,o.currency,o.parts
      FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id WHERE a.id=:'rid' RETURNING id
    ),unused AS (
      INSERT INTO commerce_attempts(order_id,connection,method,terminal)
      SELECT id,'tbank','card-renewal','synthetic36' FROM abandoned RETURNING id)
    INSERT INTO commerce_club_renewals(parent_attempt,due,attempt_id,stage)
    SELECT r.parent_attempt,r.due-interval '2 days',unused.id,'deferred'
    FROM commerce_club_renewals r CROSS JOIN unused WHERE r.attempt_id=:'rid' RETURNING attempt_id""",
        rid=renewal,
    )
    assert restorable(buyer)
    sql("UPDATE commerce_attempts SET recheck_order=true WHERE id=:'id'", id=abandoned)
    assert not restorable(buyer)
    sql("UPDATE commerce_attempts SET recheck_order=false WHERE id=:'id'", id=abandoned)
    assert restorable(buyer)
    sql("UPDATE commerce_club_renewals SET stage='created' WHERE attempt_id=:'id'", id=abandoned)
    assert restorable(buyer)
    sql(
        "UPDATE commerce_club_renewals SET stage='initializing' WHERE attempt_id=:'id'",
        id=abandoned,
    )
    assert not restorable(buyer)
    sql("UPDATE commerce_club_renewals SET stage='deferred' WHERE attempt_id=:'id'", id=abandoned)
    unsent(buyer, purchase, consent)


def unsent(buyer, purchase, consent):
    # Simulate the gap after committing an attempt and before starting Init.
    draft = dict(purchase, id=str(uuid4()))
    call("orders", buyer, draft)
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        """
      const d=await import('./dist/apps/server/modules/commerce/adapters/database.js');
      const [order,terms,proof]=process.argv.slice(1);
      const {account_id}= (await d.db.query("SELECT account_id FROM commerce_orders WHERE id=$1",[order])).rows[0];
      const {coursesReady}=await import('./dist/apps/server/modules/catalogue/index.js');
      const result=await d.startAttempt(order,account_id,'tbank',coursesReady,JSON.parse(terms),
        undefined,false,undefined,JSON.parse(proof));
      if(!result?.fresh)throw Error("new checkout required");
      const a=result.attempt;
      await d.db.query("UPDATE commerce_attempts SET created_at=now()-interval '3 minutes' WHERE id=$1",[a.id]);
      await d.recordMissing(a,async()=>true);
      await d.db.end();
    """,
        draft["id"],
        json.dumps(consent),
        json.dumps(agree(buyer, dict(order=draft["id"]))["clubAgreement"]),
    )
    assert restorable(buyer)
    assert (
        sql(
            """SELECT a.status,s.state,s.checkout_aborted FROM commerce_attempts a
       JOIN commerce_club_consents s ON s.parent_attempt=a.id WHERE a.order_id=:'o'""",
            o=draft["id"],
        )
        == "failed|cancelled|t"
    )


def paid_recheck(tariff, order, checks):
    price = 41001
    buyer, parent, offered = prepare(tariff, order, price=price, regular_price=amount)
    renewals()
    attempt, reference = sql(
        """SELECT a.id,a.external_id FROM commerce_club_renewals r
        JOIN commerce_attempts a ON a.id=r.attempt_id
        WHERE parent_attempt=:'p'""",
        p=parent,
    ).split("|")
    assert call("subscription", buyer)["reconciling"]
    settled(attempt)
    assert not call("subscription", buyer)["reconciling"]
    payment = dict(attempt=attempt, reference=reference, amount=price, connection="tbank")
    assert notify(payment) == (200, "OK")
    assert (
        sql("SELECT status,recheck_order FROM commerce_attempts WHERE id=:'a'", a=attempt)
        == "paid|t"
    )
    assert not call("subscription", buyer)["reconciling"]
    prepaid = order(buyer, tariff(6))
    pay, ref = call("attempts", buyer, agree(buyer, dict(order=prepaid, connection="test")))[
        "url"
    ].split("/")[-2:]
    assert notify(
        dict(attempt=pay, reference=ref, connection="test", amount=28300), state="failed"
    ) == (200, "OK")
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'", a=attempt) == "1"
    checks.append("Повтор подтверждения не помешал предоплате. Платёж один.")

    # Move the next (regular) period to the refusal boundary. Its price
    # is the synthetic bank's definitive-decline amount.
    settled(attempt)
    sql(
        """BEGIN;
           UPDATE commerce_club_renewals SET due=now()-interval '6 months 1 hour' WHERE attempt_id=:'a';
           UPDATE commerce_club_consents SET next_due=now()-interval '1 hour' WHERE parent_attempt=:'p';
           UPDATE access_purchase_rights SET expires_at=now()-interval '1 hour', starts_at=now()-interval '6 months 1 hour'
             WHERE purchase_id=(SELECT order_id FROM commerce_attempts WHERE id=:'a');
           COMMIT;""",
        a=attempt,
        p=parent,
    )
    renewals()
    failed = sql(
        "SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'p' AND attempt_id<>:'a'",
        p=parent,
        a=attempt,
    )
    assert failed
    settled(failed)
    assert call("subscription", buyer)["state"] == "declined"
    assert restorable(buyer)["amount"] == amount
    assert notify(payment) == (200, "OK")
    assert not call("subscription", buyer)["reconciling"]
    assert restorable(buyer)["amount"] == amount
    restored = dict(offer=offered, restore=parent, id=str(uuid4()))
    call("orders", buyer, restored)
    # A signed notification for another identifier is inconclusive until
    # the bank can verify that distinct payment.
    assert notify(payment, PaymentId="9" + str(uuid4().int)[:18])[0] != 200
    assert (
        sql(
            "SELECT status,recheck_order,cardinality(discovered) FROM commerce_attempts WHERE id=:'a'",
            a=attempt,
        )
        == "paid|t|2"
    )
    assert call("subscription", buyer)["reconciling"]
    assert not restorable(buyer)
    call("orders", buyer, dict(restored, id=str(uuid4())), 409)
    checks.append("Дубль сохранил цену. Другой идентификатор остановил оплату до сверки.")


def verify_restoration(tariff, order, enrollment_mode, checks, author):
    paid_recheck(tariff, order, checks)
    early, cancelled, _ = prepare(tariff, order, True)
    renewals()
    assert not restorable(early)
    assert (
        sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=cancelled)
        == "0"
    )
    buyer, parent, offer = prepare(tariff, order)
    newer = tariff(6, amount=61400, recurring=True)
    enrollment_mode("closed")
    renewals()
    renewal = sql(
        "SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent
    )
    assert renewal
    assert not restorable(buyer)
    assert call("subscription", buyer)["reconciling"]
    order(buyer, newer, 409)
    settled(renewal)
    assert call("subscription", buyer)["state"] == "declined"
    assert not expect(200, "courses/club", session=buyer)[1]["expires"]
    quote = restorable(buyer)
    assert quote["parent"] == parent and quote["offer"] == offer and quote["amount"] == amount
    assert not restorable(early)
    path = "offers/" + offer + "?restore=" + parent + "&enrollment=1&plans=2"
    assert call(path, early)["openClub"]
    plan = call(path, buyer)["offers"][0]
    assert (
        plan["methods"] == ["tbank"] and plan["amount"] == amount and plan["nextAmount"] == regular
    )
    assert plan["parts"][0]["discount"]["periods"] == 1
    assert plan["restoration"]["parent"] == parent
    order(buyer, offer, 404)
    purchase = dict(offer=offer, restore=parent, id=str(uuid4()))
    with hold_lock(
        f"DO $$ BEGIN PERFORM 1 FROM commerce_attempts WHERE id='{parent}' FOR UPDATE; END $$"
    ):
        call("orders", buyer, purchase, 409)
    call("orders", early, purchase, 409)
    call("orders", buyer, dict(purchase, offer=newer), 409)
    call("orders", buyer, purchase)
    consent = dict(mode="recurring-card", offer=offer, amount=regular, nextDate=plan["nextDate"])
    attempt = agree(buyer, dict(order=purchase["id"], connection="tbank", consent=consent))
    call("attempts", buyer, dict(attempt, consent=dict(consent, amount=amount)), 409)
    sql("UPDATE commerce_attempts SET recheck_order=true WHERE id=:'id'", id=renewal)
    assert not restorable(buyer)
    assert call("subscription", buyer)["reconciling"]
    call("attempts", buyer, attempt, 409)
    sql("UPDATE commerce_attempts SET recheck_order=false WHERE id=:'id'", id=renewal)
    assert (
        sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=purchase["id"]) == "0"
    )
    checks.append(
        "Добровольная отмена и невыясненный результат не дают повторной попытки. Окончательный отказ сохраняет последнюю скидку без бесплатного доступа."
    )

    preserve_retry(buyer, purchase, consent, renewal)
    enrollment_mode("open")
    other = call("offers/" + newer, buyer)["offers"][0]
    unsent(
        buyer,
        dict(offer=newer),
        dict(consent, offer=newer, amount=other["nextAmount"], nextDate=other["nextDate"]),
    )
    # An ordinary order left unpaid does not take the old terms away either.
    plain = order(buyer, newer)
    agreed = dict(consent, offer=newer, amount=other["nextAmount"], nextDate=other["nextDate"])
    left = agree(buyer, dict(order=plain, connection="tbank", consent=agreed))
    left = call("attempts", buyer, left)["url"].split("/")[-2]
    call("subscription/cancel", buyer, dict(id=left))
    assert not restorable(buyer)
    output("docker", "exec", container, "sh", "-c", f"echo DEADLINE_EXPIRED > /tmp/state-{left}")
    settled(left)
    assert restorable(buyer)["amount"] == amount
    # The rest of the scenario belongs to the first agreement alone.
    sql("UPDATE commerce_club_consents SET checkout_aborted=true WHERE parent_attempt=:'a'", a=left)
    # The current public edition drops six-month payments. The customer's
    # individual restoration window still belongs to the original agreement.
    call("club-terms", author, edition(2, plans=[dict(months=1, recurring=True)]))
    assert call("offers/" + newer, buyer)["offers"][0]["methods"] == []
    enrollment_mode("closed")
    assert call("subscription", buyer)["id"] == parent
    assert call(path, buyer)["offers"][0]["methods"] == ["tbank"]
    document = call("club-presentation", buyer, dict(offer=offer, restore=parent))
    assert document["document"] == edition() and document["restoration"] == parent

    # A tab opened earlier is not authority to charge after the deadline.
    def set_age(hours):
        sql(
            """WITH shift AS (UPDATE commerce_club_consents SET next_due=now()-make_interval(hours=>:'n'::int)
                WHERE parent_attempt=:'p' RETURNING next_due)
           UPDATE commerce_club_renewals SET due=shift.next_due FROM shift WHERE attempt_id=:'r'""",
            p=parent,
            r=renewal,
            n=hours,
        )

    check_private_checkout(buyer, offer, parent, lambda: set_age(72))
    assert not restorable(buyer)
    assert call(path, buyer)["openClub"]
    call("orders", buyer, purchase, 409)
    call("attempts", buyer, attempt, 409)
    expired = next(
        o for o in call("orders?enrollment=1&plans=2", buyer) if o["id"] == purchase["id"]
    )
    assert expired["saleClosed"]
    set_age(71)
    assert all("restoration" not in o for o in call("orders?enrollment=1", buyer))
    assert restorable(buyer)
    displayed = next(
        o for o in call("orders?enrollment=1&plans=2", buyer) if o["id"] == purchase["id"]
    )
    assert displayed["methods"] == ["tbank"] and displayed["nextAmount"] == regular
    call("orders", buyer, purchase)
    attempt = agree(buyer, attempt)
    assert (
        attempt["clubAgreement"]["edition"] == 1 and attempt["clubAgreement"]["action"] == "accept"
    )
    session = call("attempts", buyer, attempt)
    form, ref = session["url"].split("/")[-2:]
    assert check_locked(buyer, purchase["id"])["methods"] == ["tbank"]
    assert call("attempts", buyer, attempt)["url"] == session["url"]
    # The charges turned off before the payment leave the same form for one payment.
    call("subscription/cancel", buyer, dict(id=form))
    once = dict(order=purchase["id"], connection="tbank", resume=True, payOnce=True)
    left = check_locked(buyer, purchase["id"])
    assert left["methods"] == ["tbank"] and left["formState"] == "once"
    for _ in range(2):
        assert call("attempts", buyer, once)["url"] == session["url"]
    # That form closes unpaid. The old terms stay open: the order and the club both offer them.
    assert not restorable(buyer)
    output("docker", "exec", container, "sh", "-c", f"echo DEADLINE_EXPIRED > /tmp/state-{form}")
    settled(form)
    assert call("subscription", buyer)["state"] == "cancelled"
    assert restorable(buyer)["amount"] == amount
    over = next(o for o in call("orders?enrollment=1&plans=3", buyer) if o["id"] == purchase["id"])
    assert over["expired"] and over["methods"] == ["tbank"] and "saleClosed" not in over
    attempt = agree(buyer, {k: v for k, v in attempt.items() if k != "clubAgreement"})
    retried = call("attempts", buyer, attempt)
    assert retried["url"] != session["url"]
    form, ref = retried["url"].split("/")[-2:]
    payment = dict(attempt=form, reference=ref, amount=amount, connection="tbank")
    assert not expect(200, "courses/club", session=buyer)[1]["expires"]
    for _ in range(2):
        assert notify(payment, RebillId=ref) == (200, "OK")
    history = call("subscription", buyer)
    assert history["id"] == form and history["amount"] == regular and history["state"] == "active"
    assert (
        sql(
            """SELECT p.paid_at+interval '6 months'=r.expires_at, (SELECT count(*) FROM commerce_attempts WHERE order_id=p.order_id),
        (SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a')
        FROM commerce_purchases p JOIN access_purchase_rights r ON r.purchase_id=p.order_id AND r.kind='club'
        WHERE p.order_id=:'o'""",
            o=purchase["id"],
            a=form,
        )
        == "t|2|1"
    )
    assert not restorable(buyer)
    call("orders", buyer, dict(purchase, id=str(uuid4())), 409)
    renewals()
    events = output("docker", "exec", container, "cat", "/tmp/renewal-" + renewal + ".jsonl")
    assert [
        json.loads(e)["amount"] for e in events.splitlines() if json.loads(e)["action"] == "charge"
    ] == [amount]
    checks.append(
        "При закрытом наборе ручная оплата доступна до границы 72 часов. Новый срок от платежа, скидка не повторилась."
    )
