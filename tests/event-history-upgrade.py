"""Replay migrations over historical commerce and identity rows from the synthetic journey."""
from pathlib import Path
import subprocess
from uuid import uuid4
from cabinet_fixture import db, revision, status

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
    # In 044 the foreign request (10) left no row. Its cursor was overwritten
    # when the personal request (20) arrived; 045 can only recover the latter.
    apply("community", ["042-admission-owner.sql", "043-pending-observation.sql", "044-source-cursor.sql"])
    query(scratch, f"""INSERT INTO community_invitations(digest,bot,chat,person,account_id,target,expires)
        VALUES ('personal','controlled','-1003800','701','buyer','{target}',now()+interval '1 hour');
        INSERT INTO community_join_requests(bot,update_id,digest,person,managed_by,managed_target)
        VALUES ('controlled',20,'personal','701','buyer','{target}');
        INSERT INTO community_source_cursor VALUES ('controlled','-1003800','701',100,20)""")
    apply("community", ["045-admission-updates.sql"])
    assert query(scratch,"SELECT update_id FROM community_received_updates")=="20"

    def foreign_request(number, date=None):
        # Use the running build's normal authenticated handler against the scratch database.
        script = """
          import {handleCommunity} from './dist/apps/server/modules/community/index.js';
          const [id,date]=process.argv.slice(1);
          const event={chat:{id:-1003800},from:{id:701,is_bot:false},invite_link:{invite_link:'https://t.me/+foreign'}};
          if(date)event.date=Number(date);
          const response=await handleCommunity(new Request('http://localhost/internal/community/join',{method:'POST',
            headers:{Authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,'Content-Type':'application/json'},
            body:JSON.stringify({updateId:Number(id),event})}));
          if(response.status!==200 || (await response.json()).handled!==false)throw Error('unexpected response');
        """
        subprocess.run(["docker","exec","-e","PGDATABASE="+scratch,"-e","PGUSER=platform",status["project"]+"-api-1",
                        "node","--input-type=module","-e",script,str(number),*([str(date)] if date is not None else [])],check=True)

    foreign_request(10)
    assert query(scratch,"SELECT update_id,occurred_at FROM community_source_cursor")=="20|100"
    assert query(scratch,"SELECT finished,released FROM community_join_requests WHERE update_id=20")=="f|f"
    foreign_request(5,100+8*86400)
    assert query(scratch,"SELECT update_id FROM community_source_cursor")=="5"
    assert query(scratch,"SELECT finished,released FROM community_join_requests WHERE update_id=20")=="t|t"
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
