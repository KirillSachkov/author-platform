"""Replay migrations over historical commerce and identity rows from the synthetic journey."""
from pathlib import Path
import subprocess
from uuid import uuid4
from cabinet_fixture import db, revision

scratch = "event_upgrade_" + uuid4().hex
docker = ["docker", "exec", "-i", db]
def query(database, text):
    return subprocess.check_output([*docker, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", "-d", database],
                                   input=text, text=True).strip()

def apply(module, filenames):
    for filename in filenames:
        query(scratch, (Path("apps/server/modules") / module / "migrations" / filename).read_text())

query("platform", "CREATE DATABASE " + scratch)
try:
    apply("commerce", ["001-orders.sql", "002-receipts-and-refunds.sql"])
    apply("identity", ["001-identity.sql", "003-telegram.sql", "004-contact-change.sql"])
    apply("learning", ["001-progress.sql", "002-visits.sql"])
    # Only durable synthetic rows created through the buyer, bot and bank entry points.
    for table in ("commerce_orders", "commerce_attempts", "commerce_payments", "commerce_purchases",
                  "commerce_refunds", 'identity."user"', "identity.telegram_link", "learning_course_visits"):
        # Copy only columns present in the historical schema being replayed.
        columns = query(scratch, f"""SELECT string_agg(quote_ident(attname),',' ORDER BY attnum)
            FROM pg_attribute WHERE attrelid='{table}'::regclass AND attnum>0 AND NOT attisdropped""")
        rows = subprocess.check_output([*docker,"psql","-Xq","-v","ON_ERROR_STOP=1","-U","platform",
            "-d","platform","-c",f"COPY {table} ({columns}) TO STDOUT"],text=True)
        query(scratch, f"COPY {table} ({columns}) FROM STDIN;\n" + rows + "\\.\n")
    apply("activity", ["001-journal.sql"])
    apply("commerce", ["039-events.sql", "040-refund-event.sql"])
    apply("identity", ["039-link-events.sql"])
    apply("learning", ["039-historical-visits.sql"])
    for table, predicate, kind in (
        ("learning_course_visits", "true", "lesson.opened"),
        ("commerce_purchases", "issued", "access.issued_observed"),
        ("identity.telegram_link", "true", "account.link_observed"),
        ("commerce_payments", "true", "payment.confirmed"),
        ("commerce_refunds", "status='confirmed'", "refund.confirmed"),
    ):
        expected = int(query(scratch, f"SELECT count(*) FROM {table} WHERE {predicate}"))
        assert expected and int(query(scratch, f"SELECT count(*) FROM activity.event WHERE kind='{kind}'")) == expected, kind
    assert query(scratch, "SELECT count(*) FROM activity.event WHERE kind IN ('account.linked','access.issued')") == "0"
    assert query(scratch, """SELECT count(*) FROM activity.event r WHERE r.kind='refund.confirmed' AND NOT EXISTS (
        SELECT FROM activity.event p WHERE p.kind='payment.confirmed' AND p.objects->>'payment'=r.objects->>'payment')""") == "0"
    print("PASS",revision,"historical payments/refunds agree; issuance and current link are observations")
finally:
    query("platform", "DROP DATABASE " + scratch)
