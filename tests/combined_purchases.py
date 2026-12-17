"""Two synthetic order histories, a shared lesson and independent access bases."""

import subprocess
from contextlib import contextmanager
from uuid import uuid4

from cabinet_fixture import db, expect, output, publish_test_offer, sql
from support_bank_fixture import attempt, container, notify, order_row, setup, wait


@contextmanager
def hold_catalog():
    # The HTTP handler has resolved the email session when it reaches the
    # catalog. Hold that read while the other browser confirms a merge.
    with subprocess.Popen(
        ["docker", "exec", "-i", db, "psql", "-XAtq", "-U", "platform", "-v", "ON_ERROR_STOP=1"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as holder:
        holder.stdin.write(
            "BEGIN; LOCK TABLE commerce_offers IN ACCESS EXCLUSIVE MODE;\n\\echo locked\n"
        )
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == "locked"
        try:
            yield
        finally:
            holder.stdin.write("ROLLBACK;\n\\q\n")
            holder.stdin.flush()
            holder.wait(timeout=5)


def waiting_for_catalog():
    wait(
        lambda: sql("""SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock'
        AND query ILIKE '%from commerce_offers%'""")
        == "1"
    )


def paid_course(author, buyer, old_identity=None):
    course = expect(200, "courses", dict(action="create", title="Свет в кадре"), author)[1]["id"]
    lesson = expect(
        200,
        "courses",
        dict(
            action="addLesson",
            courseId=course,
            version=1,
            title="Три источника",
            text="Найди тень",
            publish=True,
        ),
        author,
    )[1]["materialId"]
    expect(200, "courses", dict(action="publishProgramme", courseId=course, version=2), author)
    part = dict(kind="course", id=course, title="Свет в кадре", days=None)
    offer = publish_test_offer(dict(title="Свет в кадре", amount=17000, parts=[part]), author)["id"]
    order = str(uuid4())
    if old_identity:
        # A buyer without a login address can already have an imported order.
        sql(
            """INSERT INTO commerce_orders (id,account_id,email,offer_id,title,amount,currency,parts)
             SELECT :'id',:'buyer','snapshot@example.test',id,title,amount,currency,parts
               FROM commerce_offers WHERE id=:'offer'""",
            id=order,
            buyer=old_identity,
            offer=offer,
        )
    else:
        expect(200, "commerce/orders", dict(id=order, offer=offer), buyer)
    sale = attempt(buyer, order, 17000, "test")
    assert notify(sale) == (200, "OK")
    process()
    wait(lambda: order_row(buyer, order)["issued"])
    route = f"courses/{course}/lessons/{lesson}"
    expect(200, route, session=buyer)
    assert expect(200, route + "/progress", {"visit": True}, buyer)[1]["visitId"]
    expect(200, f"lessons/{lesson}/progress", dict(completed=True), buyer)
    return sale, route, lesson


def process():
    output(
        "docker",
        "exec",
        container,
        "node",
        "--input-type=module",
        "-e",
        "import {processPurchases} from './dist/apps/server/modules/commerce/index.js'; await processPurchases()",
    )


def purchase_history(author, address, mail, chat):
    setup()

    def account(session):
        return expect(200, "account", session=session)[1]["accountId"]

    source, destination = account(mail), account(chat)
    left, first, lesson = paid_course(author, mail)
    right, second, another = paid_course(author, chat, destination)
    recording, basis = str(uuid4()), str(uuid4())
    sql(
        """
      INSERT INTO learning_positions(account_id,recording,seconds) VALUES
        (:'source',:'recording',23.5),(:'dest',:'recording',7.25);
      INSERT INTO learning_bookmarks(account_id,material_id) VALUES
        (:'source',:'lesson'),(:'dest',:'other'),(:'dest',:'lesson');
      INSERT INTO learning_lessons(account_id,material,completed) VALUES
        (:'dest',:'lesson',false) ON CONFLICT DO NOTHING;
      INSERT INTO access_course_grants(account_id,course_id,expires_at) VALUES
        (:'source',:'basis',NULL),(:'dest',:'basis',now()+interval '24 hours');
      """,
        source=source,
        dest=destination,
        recording=recording,
        lesson=lesson,
        other=another,
        basis=basis,
    )

    def verify(session):
        assert account(session) == destination
        # The HTTP reader can have captured the old subject just before the
        # merge. Cross the same public learning boundary after the change.
        output(
            "docker",
            "exec",
            container,
            "node",
            "--input-type=module",
            "-e",
            """import {mark,visit,setBookmark} from './dist/apps/server/modules/learning/index.js';
               const [buyer, material] = process.argv.slice(1);
               await mark(buyer, material, true, async () => []);
               await visit(buyer, material, null);
               await setBookmark(buyer, material, true);""",
            source,
            lesson,
        )
        assert (
            sql(
                """SELECT
                  (SELECT count(*) FROM learning_lessons WHERE account_id=:'id'),
                  (SELECT count(*) FROM learning_bookmarks WHERE account_id=:'id')""",
                id=source,
            )
            == "0|0"
        )
        assert {o["id"] for o in expect(200, "commerce/orders", session=session)[1]} == {
            left["order"],
            right["order"],
        }
        for sale, route in ((left, first), (right, second)):
            assert notify(sale) == (200, "OK")
            row = order_row(session, sale["order"])
            assert row["issued"] and row["payments"] == 1
            expect(200, route, session=session)
        assert sql(
            """SELECT string_agg(email,',' ORDER BY email) FROM commerce_orders
              WHERE account_id=:'id'""",
            id=destination,
        ) == ",".join(sorted([address, "snapshot@example.test"]))
        assert (
            sql(
                """SELECT
         (SELECT count(*) FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id WHERE o.account_id=:'id'),
         (SELECT count(*) FROM access_purchase_rights WHERE account_id=:'id'),
         (SELECT count(*) FROM access_course_grants WHERE account_id=:'id' AND expires_at IS NULL),
         (SELECT count(*) FROM learning_lessons WHERE account_id=:'id' AND completed),
         (SELECT count(*) FROM learning_bookmarks WHERE account_id=:'id'),
         (SELECT seconds FROM learning_positions WHERE account_id=:'id' AND recording=:'video'),
         (SELECT count(*) FROM learning_course_completions WHERE account_id=:'id'),
         (SELECT count(*) FROM learning_course_visits WHERE account_id=:'id')""",
                id=destination,
                video=recording,
            )
            == "2|2|1|2|2|23.5|2|2"
        )
        assert (
            sql(
                """SELECT count(*) FROM (
         SELECT account_id FROM commerce_orders UNION ALL SELECT account_id FROM access_purchase_rights
         UNION ALL SELECT account_id FROM learning_lessons UNION ALL SELECT account_id FROM learning_positions
         UNION ALL SELECT account_id FROM learning_bookmarks UNION ALL SELECT account_id FROM learning_course_visits
         UNION ALL SELECT account_id FROM learning_course_completions UNION ALL SELECT account_id FROM access_course_grants
         ) old WHERE account_id=:'id'""",
                id=source,
            )
            == "0"
        )

    return verify
