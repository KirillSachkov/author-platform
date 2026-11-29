"""Commerce work expected in the operator's read-only recovery report."""
from datetime import datetime
import json
import time


def seed_commerce_queue(period):
    from cabinet_fixture import sql
    parent, child = period["parent"], period["child"]
    latest = sql("SELECT order_id FROM commerce_attempts WHERE id=:'id'", id=child)
    email = sql("""SELECT o.email FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id
                   WHERE a.id=:'id'""", id=parent)
    # Take the point after a settled renewal and before the next reservation.
    due = sql("""UPDATE commerce_club_consents SET next_due=date_trunc('second', now())+interval '60 seconds'
                 WHERE parent_attempt=:'id' AND state='active' RETURNING next_due""", id=parent)
    assert due and email and latest
    return dict(parent=parent, child=child, latest=latest, email=email, due_at=due)


def wait_commerce_due(sample):
    from cabinet_fixture import sql
    remaining = float(sql("SELECT extract(epoch FROM :'due'::timestamptz-now())", due=sample["due_at"]))
    assert remaining <= 61, remaining
    if remaining > 0:
        time.sleep(remaining + .1)


def assert_reminders(backlog, orders):
    reminders = [row["id"] for row in backlog if row["kind"] == "club-reminder"]
    assert sorted(reminders) == sorted(orders), ("Расписание напоминаний", reminders, orders)


def assert_commerce_queue(sample, backlog, bank_calls):
    due = [row for row in backlog if row["kind"] == "renewal-due" and row["id"] == sample["parent"]]
    assert len(due) == 1, ("Не видно срока следующего продления", backlog)
    assert due[0]["state"] == "due"
    assert datetime.fromisoformat(due[0]["due_at"]) == datetime.fromisoformat(sample["due_at"])
    assert_reminders(backlog, [])
    assert not bank_calls, bank_calls
    from cabinet_fixture import sql
    assert sql("""SELECT count(*) FROM commerce_club_renewals
                  WHERE parent_attempt=:'id' AND due=:'due'""", id=sample["parent"], due=sample["due_at"]) == "0"
    assert any(row["kind"] == "payment-receipt" and row["id"] == sample["child"] for row in backlog), backlog


def assert_manual_reminder(sample):
    from cabinet_fixture import account, expect, output
    _, member = account(sample["email"])
    expect(200, "commerce/subscription/cancel", dict(id=sample["parent"]), member)
    backlog = json.loads(output("./stand", "reconcile"))
    assert_reminders(backlog, [sample["latest"]])
