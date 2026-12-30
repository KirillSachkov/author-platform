"""Exercise the same dispatch path as a worker and a manual reconciliation."""

import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from cabinet_fixture import account, api, expect, output, sql
from support_bank_fixture import container, notify, wait
from stand_lock import hold_lock
from club_terms_fixture import show, agreement
from club_restoration import settled


def commerce(path, who, body=None, code=200):
    if path == "subscription":
        path += "?agreements=1"
    return expect(code, "commerce/" + path, body, who)[1]


def notification(author, who, card, amount=53100, defer=False, receipt=None):
    offer = str(uuid4())
    commerce(
        "tariffs", author, dict(id=offer, months=1, recurring=True, amount=amount, notify=False)
    )
    oid = str(uuid4())
    contact = {"receiptContact": receipt} if receipt else {}
    commerce("orders", who, dict(id=oid, offer=offer, **contact))
    view = show(who, order=oid)
    consent = dict(
        mode="recurring-card", offer=offer, amount=amount, nextDate=view["calendar"]["nextDate"]
    )
    body = dict(
        order=oid, connection="tbank", clubAgreement=agreement(view), consent=consent, **contact
    )
    url = commerce("attempts", who, body)["url"]
    aid, ref = url.split("/")[-2:]
    payment = dict(attempt=aid, reference=ref, amount=amount, connection="tbank")

    def finish():
        assert notify(payment, RebillId=ref, CardId=card, Pan="400000******4321") == (200, "OK")
        settled(aid)

    if not defer:
        finish()
    return oid, aid, finish


def use_bank(program):
    return output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        """
      const r=await import('./dist/apps/server/modules/commerce/adapters/renewals.js');
      const bank=await import('./dist/apps/server/modules/commerce/adapters/bank.js');
      const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');
      const terminal=process.env.TBANK_TERMINAL;
      if(terminal!=='synthetic36')throw Error('wrong terminal');
    """
        + program,
    )


def due(parent):
    sql(
        "UPDATE commerce_club_consents SET next_due=now()-interval '1 second' WHERE parent_attempt=:'a'",
        a=parent,
    )


def prepared(parent):
    due(parent)
    use_bank("await r.reserveRenewal(terminal);await r.prepareRenewal(terminal)")
    child = sql(
        """SELECT r.attempt_id FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id
     WHERE r.parent_attempt=:'p' AND r.stage IN ('created','initializing') AND a.status='pending' AND a.external_id IS NOT NULL""",
        p=parent,
    )
    assert child
    return child


def charges(child):
    records = output(
        "docker",
        "exec",
        container,
        "sh",
        "-ec",
        'if test -f "/tmp/renewal-$1.jsonl"; then cat "/tmp/renewal-$1.jsonl"; fi',
        "_",
        child,
    )
    return sum(json.loads(line)["action"] == "charge" for line in records.splitlines())


def unsent_refusal(author, checks):
    _, who = account()
    _, parent, _ = notification(author, who, "345681")
    due(parent)
    use_bank("await r.reserveRenewal(terminal)")
    child = sql(
        """SELECT r.attempt_id FROM commerce_club_renewals r JOIN commerce_attempts a
      ON a.id=r.attempt_id WHERE r.parent_attempt=:'p' AND r.stage='created'
      AND a.status='unknown' AND a.external_id IS NULL""",
        p=parent,
    )
    assert child
    assert commerce("subscription/refuse", who, dict(id=parent))["prohibited"]
    sql(
        "UPDATE commerce_attempts SET created_at=now()-interval '3 minutes' WHERE id=:'id'",
        id=child,
    )
    use_bank(
        """
        const d=await import('./dist/apps/server/modules/commerce/adapters/database.js');
        await Promise.all([processRenewal(),processRenewal()]);
        const id="""
        + json.dumps(child)
        + """;
        const missing = async a => (await bank.reconcile(a,d.rememberReferences))==='missing';
        await d.observeAttempt(id,async a=>{
            if (!await missing(a)) throw Error('unexpected initial payment');
            // A single lookup is insufficient. Neither a timeout nor a
            // contradictory second observation can release this attempt.
            await d.recordMissing(a,async()=>false);
            if ((await d.db.query("SELECT status FROM commerce_attempts WHERE id=$1",[id])).rows[0].status!=='unknown')
              throw Error('released a possible payment');
            await d.recordMissing(a,()=>missing(a));
        });
        await processRenewal();
    """
    )
    assert (
        sql(
            """SELECT r.stage,a.status,commerce_needs_recheck(a.status,a.recheck_order)
       FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id
       WHERE r.attempt_id=:'id'""",
            id=child,
        )
        == "closed|failed|f"
    )
    assert not charges(child)
    assert not commerce("subscription", who)["reconciling"]
    checks.append("После запрета неотправленный заказ закрыт по второй сверке.")


def protections(author, checks):
    unsent_refusal(author, checks)
    _, who = account()
    _, someone = account()
    order, first, _ = notification(author, who, "345678")
    assert commerce("subscription", who)["state"] == "active"
    commerce("subscription/cancel", who, dict(id=first))
    assert not commerce("subscription", who)["prohibited"]
    def presentation():
        terms = commerce("subscription?resume=1", who)["resume"]
        assert "4321" in terms["permission"] and "531 ₽" in terms["permission"].replace("\xa0", " ")
        return commerce("subscription/resume-terms", who, dict(id=first, digest=terms["digest"]))

    refund = presentation()
    sql("""INSERT INTO commerce_refunds(connection,external_id,attempt_id,status)
         SELECT connection,external_id,id,'pending' FROM commerce_attempts WHERE id=:'a'""", a=first)
    commerce("subscription/resume", who, dict(presentation=refund["id"], agreed=True), 409)
    sql("UPDATE commerce_refunds SET status='failed' WHERE attempt_id=:'a'", a=first)
    obsolete = presentation()
    sql("UPDATE commerce_club_consents SET amount=amount+1 WHERE parent_attempt=:'a'", a=first)
    commerce("subscription/resume", who, dict(presentation=obsolete["id"], agreed=True), 409)
    sql("UPDATE commerce_club_consents SET amount=amount-1 WHERE parent_attempt=:'a'", a=first)
    shown = presentation()
    accept = dict(presentation=shown["id"], agreed=True)
    commerce("subscription/resume", someone, accept, 409)
    commerce("subscription/resume", who, dict(accept, agreed=False), 400)
    before = commerce("subscription", who)
    with ThreadPoolExecutor(2) as pool:
        def submit(_):
            return api("commerce/subscription/resume", accept, who)[0]
        assert sorted(pool.map(submit, range(2))) == [200, 409]
    after = commerce("subscription", who)
    assert after["state"] == "active" and after["next_due"] == before["next_due"]
    assert sql("SELECT count(*) FROM commerce_resumptions WHERE parent_attempt=:'a' AND accepted_at>=shown_at", a=first) == "1"
    commerce("subscription/cancel", who, dict(id=first))
    commerce("subscription/resume", who, accept, 409)
    stale = dict(accept, presentation=presentation()["id"])
    order2, second, _ = notification(author, who, "345678")
    commerce("subscription/resume", who, stale, 409)
    child = prepared(second)
    assert not charges(child)

    # A worker may have a reservation whose deadline was moved by a gift.
    # Even a matching reservation must not be sent before its new due time.
    def shift(period):
        sql(
            """WITH changed AS (UPDATE commerce_club_consents SET next_due=now()+:'shift'::interval
          WHERE parent_attempt=:'p' RETURNING next_due)
          UPDATE commerce_club_renewals SET due=changed.next_due FROM changed WHERE attempt_id=:'a'""",
            shift=period,
            p=second,
            a=child,
        )

    shift("1 day")
    use_bank(
        "if(await r.dispatchCharge(terminal,bank.chargeRenewal))throw Error('premature charge')"
    )
    assert charges(child) == 0
    shift("-1 second")
    commerce("subscription/refuse", someone, dict(id=first), 404)
    # The refusal is queued under the exclusive lock. Neither a manual
    # dispatch nor a worker may pass it via another consent for this card.
    with ThreadPoolExecutor(2) as pool:
        with hold_lock("LOCK TABLE commerce_card_refusals IN SHARE MODE"):
            refusing = pool.submit(commerce, "subscription/refuse", who, dict(id=first))
            wait(
                lambda: sql(
                    "SELECT count(*) FROM pg_locks WHERE relation='commerce_card_refusals'::regclass AND NOT granted"
                )
                != "0"
            )
            worker = pool.submit(use_bank, "await processRenewal()")
            use_bank(
                "if(await r.dispatchCharge(terminal,bank.chargeRenewal))throw Error('refusal pending')"
            )
            worker.result(timeout=7)
            assert charges(child) == 0
        result = refusing.result(timeout=8)
    assert result["prohibited"] and result["refusedAt"]
    assert commerce("subscription/refuse", who, dict(id=first)) == result
    current = commerce("subscription", who)
    assert current["prohibited"] and current["last4"] == "4321" and current["state"] == "cancelled"
    use_bank(
        """await Promise.all([processRenewal(),processRenewal(),r.dispatchCharge(terminal,bank.chargeRenewal)])"""
    )
    assert charges(child) == 0
    assert (
        sql(
            "SELECT count(*) FROM commerce_purchases WHERE order_id=:'o' AND revoked_at IS NULL",
            o=order2,
        )
        == "1"
    )
    commerce("refund-request", someone, dict(order=order2), 404)
    commerce("refund-request", who, dict(order=order2), 404)
    ref = sql("SELECT external_id FROM commerce_payments WHERE attempt_id=:'id'", id=second)
    refund = dict(action="refund", connection="tbank", external_id=ref)
    expect(403, "support", refund, who)
    # The v2 plan catalogue and support readers predate card controls. They
    # use strict decoders and must not receive the new fields implicitly.
    for path in ("orders", "orders?plans=2"):
        old = next(x for x in commerce(path, who) if x["id"] == order2)
        assert "clubControls" not in old
    legacy = expect(200, "commerce/subscription", session=who)[1]
    assert not {"notice", "prohibited", "last4"}.intersection(legacy)
    previous = expect(200, "support", dict(action="read", id=order2), author)[1]
    assert "refundRequest" not in previous["order"]
    assert all("binding" not in item for item in previous["attempts"])
    old_list = expect(200, "support", dict(action="list", query=order2), author)[1]
    assert len(old_list["orders"]) == 1 and "refundRequest" not in old_list["orders"][0]
    card = expect(200, "support", dict(action="read", id=order2, clubTerms=True), author)[1]
    assert "refundRequest" not in card["order"]
    mine = next(x for x in commerce("orders?plans=2&agreements=1", who) if x["id"] == order2)
    assert mine["clubControls"] == dict(
        bindings=[dict(parent=second, last4="4321", prohibited=True)]
    )
    assert any(a.get("binding", {}).get("prohibited") for a in card["attempts"])
    assert sql("SELECT count(*) FROM commerce_refunds WHERE attempt_id=:'a'", a=second) == "0"
    assert expect(200, "support", refund, author)[1]["status"] == "confirmed"
    assert (
        sql(
            """SELECT count(*) FILTER(WHERE order_id=:'first' AND revoked_at IS NULL),
                  count(*) FILTER(WHERE order_id=:'second' AND revoked_at IS NOT NULL)
           FROM commerce_purchases WHERE order_id IN (:'first',:'second')""",
            first=order,
            second=order2,
        )
        == "1|1"
    )
    assert not charges(child)
    checks.append(
        "Запрет остановил два обработчика и ручной повтор. Возврат через поддержку сохранил первую покупку."
    )
    _, late = account()
    oid, aid, finish = notification(author, late, "345679", defer=True)
    by_mail = dict(action="refuseCharges", id=oid, parent=aid, receivedByEmail=True)
    expect(403, "support", by_mail, someone)
    refused = expect(200, "support", by_mail, author)[1]
    assert refused["prohibited"]
    finish()
    assert commerce("subscription", late)["prohibited"]
    assert commerce("subscription", late)["state"] == "cancelled"
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'a'", a=aid) == "1"
    checks.append("Отказ через поддержку до ответа банка сохранился после подтверждения оплаты.")

    _, cancelled = account()
    _, stopped, _ = notification(author, cancelled, "344442")
    commerce("subscription/cancel", cancelled, dict(id=stopped))
    terms = commerce("subscription?resume=1", cancelled)["resume"]
    shown = commerce("subscription/resume-terms", cancelled, dict(id=stopped, digest=terms["digest"]))
    commerce("subscription/refuse", cancelled, dict(id=stopped))
    commerce("subscription/resume", cancelled, dict(presentation=shown["id"], agreed=True), 409)
    assert "resume" not in commerce("subscription?resume=1", cancelled)
    _, conflict = account()
    _, mandate, _ = notification(author, conflict, "347821")
    commerce("subscription/cancel", conflict, dict(id=mandate))
    terms = commerce("subscription?resume=1", conflict)["resume"]
    shown = commerce("subscription/resume-terms", conflict, dict(id=mandate, digest=terms["digest"]))
    ref = sql("SELECT external_id FROM commerce_attempts WHERE id=:'a'", a=mandate)
    payment = dict(attempt=mandate, reference=ref, amount=53100, connection="tbank")
    assert notify(payment, RebillId=ref, CardId="347822", Pan="400000******4321") == (200, "OK")
    settled(mandate)
    assert "resume" not in commerce("subscription?resume=1", conflict)
    commerce("subscription/resume", conflict, dict(presentation=shown["id"], agreed=True), 409)

    _, unsure = account()
    _, parent, _ = notification(author, unsure, "345680", amount=41004)
    commerce("subscription/cancel", unsure, dict(id=parent))
    terms = commerce("subscription?resume=1", unsure)["resume"]
    shown = commerce("subscription/resume-terms", unsure, dict(id=parent, digest=terms["digest"]))
    commerce("subscription/resume", unsure, dict(presentation=shown["id"], agreed=True))
    use_bank("await processRenewal()")
    assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'a'", a=parent) == "0"
    child = prepared(parent)
    use_bank("""try { await r.dispatchCharge(terminal,bank.chargeRenewal);throw Error('expected lost response') }
        catch(e){if(e.message!=='bank unavailable')throw e}""")
    assert charges(child) == 1
    refusal = commerce("subscription/refuse", unsure, dict(id=parent))
    assert refusal["prohibited"] and refusal["reconciling"]
    use_bank(
        """await Promise.all([processRenewal(),processRenewal(),r.dispatchCharge(terminal,bank.chargeRenewal)])"""
    )
    assert charges(child) == 1
    output("docker", "exec", container, "touch", "/tmp/resolve-" + child)
    settled(child)
    settled(child)
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'id'", id=child) == "1"
    end = commerce("subscription", unsure)
    assert end["prohibited"] and not end["reconciling"] and end["state"] == "cancelled"
    use_bank("await processRenewal()")
    assert charges(child) == 1
    checks.append("Две сверки учли один период без повторного списания.")
