"""Unacknowledged sends and a delayed contact change on the synthetic restore."""
from subprocess import CalledProcessError
from uuid import uuid4

from cabinet_fixture import expect, sql
from identity_fixture import update, updates, user


def seed_identity_queue(account_id, order, author):
    membership = str(uuid4())
    sql("""INSERT INTO identity.membership_reconciliation
           (change_id,account_id,bot,previous_telegram,retry_after)
           VALUES (:'id',:'account','controlled','43002',now()+interval '1 day')""",
        id=membership, account=account_id)
    receipt, settled = next(updates), next(updates)
    try:
        update(user, "/start", update_id=receipt, delivery="unavailable")
    except CalledProcessError:
        assert sql("SELECT reply->>'kind' FROM identity.telegram_receipt WHERE bot='controlled' AND update_id=:'id' AND outcome IS NULL", id=receipt) == "material"
    else:
        raise AssertionError("Ожидался неподтверждённый ответ Telegram")
    assert update(user, "/start", update_id=settled)["outcome"] == "delivered"
    challenge = expect(200, "support", dict(action="recover", id=order, email="recovery@example.test",
                       idempotencyKey=str(uuid4()), independentlyVerified=True), author)[1]["id"]
    # Snapshot the durable challenge between SMTP acceptance and its database acknowledgement.
    sql("""UPDATE identity.account_recovery SET delivered_at=NULL
           WHERE id=:'id'""", id=challenge)
    return dict(membership=membership, receipt=f"controlled:{receipt}", settled=f"controlled:{settled}", challenge=challenge)


def assert_identity_queue(sample, jobs):
    assert ("membership-reconciliation", sample["membership"], "scheduled") in jobs
    assert ("telegram-reply", sample["receipt"], "unknown") in jobs
    assert ("recovery-mail", sample["challenge"], "unknown") in jobs
    assert all(job[1] != sample["settled"] for job in jobs)
