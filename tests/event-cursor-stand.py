"""Hold one real checkout just before commit while a second checkout and reader run."""
from concurrent.futures import ThreadPoolExecutor
import os
import secrets
import subprocess
import time
from uuid import uuid4
from urllib.request import Request, urlopen
import json
from cabinet_fixture import account, db, expect, revision, sql, web

def read(after):
    request = Request(web + "/api/v1/events?after=" + after + "&limit=100",
                      headers={"Authorization": "Bearer " + os.environ["CRM_READER_TOKEN"]})
    with urlopen(request, timeout=5) as response:
        return json.load(response)

def drain(after):
    events = []
    while True:
        page = read(after)
        events.extend(page["events"])
        after = page["nextCursor"]
        if not page["events"]:
            return after, events

def until(check):
    deadline = time.monotonic() + 8
    while not check():
        assert time.monotonic() < deadline, "transaction did not reach the expected lock"
        time.sleep(.05)

def main():
    _, buyer = account()
    offers = expect(200, "commerce/offers")[1]["offers"]
    assert offers, "run the controlled purchase journey first"
    first, second = str(uuid4()), str(uuid4())
    hold = secrets.randbelow(1000000000) + 100000000
    suffix = uuid4().hex
    gate = "test_checkout_commit_" + suffix
    # The test changes only transaction timing. Both orders are created by the buyer API.
    sql(f"""CREATE FUNCTION {gate}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock({hold}); RETURN NEW; END $$;
        CREATE CONSTRAINT TRIGGER {gate} AFTER INSERT ON commerce_orders
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.id='{first}') EXECUTE FUNCTION {gate}();""")
    try:
        with subprocess.Popen(["docker","exec","-i",db,"psql","-XAtq","-v","ON_ERROR_STOP=1","-U","platform"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as holder:
            holder.stdin.write(f"SELECT pg_advisory_lock({hold});\n\\echo locked\n")
            holder.stdin.flush()
            while holder.stdout.readline().strip() != "locked":
                assert holder.poll() is None
            initial, _ = drain("0")
            def create(order):
                expect(200, "commerce/orders", {"id":order,"offer":offers[0]["id"]}, buyer)
            with ThreadPoolExecutor(max_workers=2) as pool:
                try:
                    a = pool.submit(create, first)
                    until(lambda: sql(f"SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid={hold} AND NOT granted") == "1")
                    b = pool.submit(create, second)
                    until(lambda: b.done() or sql("SELECT count(*) FROM pg_stat_activity WHERE wait_event='transactionid' AND query LIKE 'INSERT INTO commerce_orders%'") != "0")
                    cursor, before_commit = drain(initial)
                    assert not any(e["objects"].get("order")==first for e in before_commit)
                finally:
                    holder.stdin.write("\\q\n")
                    holder.stdin.flush()
                    holder.wait(timeout=5)
                a.result()
                b.result()
            _, remaining = drain(cursor)
            ids = [e["objects"].get("order") for e in before_commit + remaining if e["type"] == "checkout.started"]
            assert ids.count(first) == ids.count(second) == 1, "reader skipped or repeated a committed checkout"
    finally:
        sql(f"DROP TRIGGER {gate} ON commerce_orders; DROP FUNCTION {gate}();")
    print("PASS", revision, "two concurrent buyer checkouts, reader before and after commit")

if __name__ == "__main__":
    main()
