"""Concurrent changes to enrollment, using the public checkout and the owned test bank."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import subprocess
from uuid import uuid4

from cabinet_fixture import account, db, expect, output, sql
from support_bank_fixture import container, notify, wait


@contextmanager
def hold_consent_write():
    # Allow quotes and eligibility checks. Stop a new checkout at its final consent
    # write so an author's closure queues on the still-locked enrollment row.
    with subprocess.Popen(
        ["docker", "exec", "-i", db, "psql", "-XAtq", "-U", "platform", "-v", "ON_ERROR_STOP=1"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as holder:
        holder.stdin.write(
            "BEGIN; LOCK TABLE commerce_club_consents IN SHARE MODE;\n\\echo locked\n"
        )
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == "locked"
        try:
            yield
        finally:
            holder.stdin.write("ROLLBACK;\n\\q\n")
            holder.stdin.flush()
            holder.wait(timeout=5)


def verify_subscription(author, save, page, bot_offer):
    plan = str(uuid4())
    amount = 36700
    expect(
        200,
        "commerce/tariffs",
        dict(id=plan, months=6, recurring=True, amount=amount, notify=False),
        author,
    )
    link = bot_offer(plan)

    def checkout():
        _, buyer = account()
        offer = expect(200, "commerce/offers/" + plan, session=buyer)[1]["offers"][0]
        order = str(uuid4())
        expect(200, "commerce/orders", dict(id=order, offer=plan), buyer)
        consent = dict(mode="recurring-card", offer=plan, amount=amount, nextDate=offer["nextDate"])
        return buyer, dict(order=order, connection="tbank", consent=consent)

    def submissions():
        records = output(
            "docker",
            "exec",
            container,
            "sh",
            "-ec",
            "if test -f /tmp/bank-submissions.jsonl; then cat /tmp/bank-submissions.jsonl; fi",
        )
        return [json.loads(row) for row in records.splitlines()]

    buyer, body = checkout()
    before = submissions()
    with ThreadPoolExecutor(2) as pool:
        with hold_consent_write():
            attempt = pool.submit(expect, 409, "commerce/attempts", body, buyer)
            wait(
                lambda: sql("""SELECT count(*) FROM pg_locks WHERE NOT granted AND mode='RowExclusiveLock'
                      AND relation='commerce_club_consents'::regclass""")
                == "1"
            )
            closing = pool.submit(save, "closed")
            wait(
                lambda: sql("""SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock'
                       AND query LIKE 'UPDATE commerce_club_enrollment SET %'""")
                == "1"
            )
        assert closing.result()["effective"] == "closed"
        attempt.result()
    assert submissions() == before
    assert (
        sql(
            """SELECT a.status,s.state,a.external_id IS NULL FROM commerce_attempts a
            JOIN commerce_club_consents s ON s.parent_attempt=a.id WHERE a.order_id=:'o'""",
            o=body["order"],
        )
        == "failed|cancelled|t"
    )

    save("open")
    buyer, body = checkout()
    url = expect(200, "commerce/attempts", body, buyer)[1]["url"]
    parent, reference = url.split("/")[-2:]
    save("waitlist")
    notice = page(link, buyer)
    assert 'data-club-waitlist="join"' in notice and "Продолжи оплату" not in notice
    assert 'data-club-waitlist="join"' in page("/orders/" + body["order"], buyer)
    expect(409, "commerce/attempts", body, buyer)
    assert notify(
        dict(connection="tbank", attempt=parent, reference=reference, amount=amount),
        RebillId=reference,
    ) == (200, "OK")
    assert expect(200, "commerce/subscription", session=buyer)[1]["state"] == "active"
    sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'p'", p=parent)
    before = submissions()
    script = "const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');await processRenewal()"
    output(
        "docker",
        "exec",
        "-e",
        "CLUB_SALES_AUTHORIZED=",
        container,
        "node",
        "--input-type=module",
        "-e",
        script,
    )
    assert submissions() == before
    assert (
        sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'p'", p=parent)
        == "0"
    )
    assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=body["order"]) == "1"
    expect(200, "commerce/subscription/cancel", dict(id=parent), buyer)
    save("open")
