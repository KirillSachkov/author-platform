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
    apply("community", ["001-invitations.sql", "002-join-requests.sql", "039-membership.sql", "040-approved-observation.sql"])
    target, contact = str(uuid4()), str(uuid4())
    row = f"'old','{target}','{contact}'"
    query(scratch, f"INSERT INTO community_membership_observations VALUES ({row},nextval('community_observation_order'),true)")
    for interim_schema in (False, True):
        if interim_schema:
            query(scratch, """ALTER TABLE community_join_requests DROP COLUMN released;
                ALTER TABLE community_membership_observations DROP COLUMN observation;
                DROP SEQUENCE community_observation_order""")
        apply("community", ["041-membership-observation.sql"])
        assert query(scratch, "SELECT bool_and(observation IS NOT NULL) FROM community_membership_observations") == "t"
        new_contact = str(uuid4())
        query(scratch, f"""INSERT INTO community_membership_observations(account_id,target,contact,member)
            VALUES ('current','{target}','{new_contact}',false);
            UPDATE community_membership_observations SET member=true WHERE contact='{new_contact}'""")
        assert query(scratch, f"SELECT count(*) FROM activity.event WHERE kind='community.joined' AND objects->>'contact'='{new_contact}'") == "1"
    apply("commerce", ["039-events.sql", "040-refund-event.sql"])
    apply("commerce", ["042-receipt-documents.sql"])
    query(scratch, """INSERT INTO commerce_receipts(connection,external_id,attempt_id,kind,status,receipt_id,receipt_url)
        SELECT connection,external_id,attempt_id,'payment','issued','legacy-a','https://fiscal.example.test/a'
        FROM commerce_payments LIMIT 1;
        INSERT INTO commerce_receipt_documents
        SELECT connection,external_id,kind,d,NULL,now() FROM commerce_receipts CROSS JOIN (VALUES ('legacy-a'),('legacy-b')) AS doc(d)""")
    query(scratch, "CREATE TABLE platform_migrations(name text PRIMARY KEY)")
    migration=Path("apps/server/modules/commerce/migrations/043-document-state.sql").read_text()
    query(scratch,"BEGIN;"+migration+"INSERT INTO platform_migrations VALUES ('commerce/migrations/043-document-state.sql'); COMMIT;")
    query(scratch,"""INSERT INTO commerce_receipt_documents SELECT connection,external_id,kind,'live-043',NULL,now(),'issued'
        FROM commerce_receipts LIMIT 1""")
    apply("commerce", ["044-receipt-observations.sql"])
    assert query(scratch,"SELECT status FROM commerce_support_receipts WHERE receipt_id='live-043'")=="issued"
    assert query(scratch,"SELECT string_agg(status,',' ORDER BY receipt_id) FROM commerce_support_receipts WHERE receipt_id LIKE 'legacy-%'")=="unknown,unknown"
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
