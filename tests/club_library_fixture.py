"""Expire a synthetic membership while a real HTTP operation waits for its edition."""
from concurrent.futures import ThreadPoolExecutor
import time
from cabinet_fixture import sql
from stand_lock import hold_lock


def expire_while_loading(user, operation):
    with ThreadPoolExecutor(max_workers=1) as pool:
        with hold_lock("LOCK TABLE catalogue_library_editions IN ACCESS EXCLUSIVE MODE"):
            sql("""UPDATE access_purchase_rights SET expires_at=clock_timestamp()+interval '2 seconds'
                   WHERE account_id=:'u' AND kind='club' AND expires_at>clock_timestamp()""", u=user)
            task = pool.submit(operation)
            deadline = time.monotonic() + 1.8
            while sql("""SELECT count(*) FROM pg_locks WHERE relation='catalogue_library_editions'::regclass
                         AND NOT granted""") != "1":
                assert time.monotonic() < deadline, "Request failed to reach the edition lock"
                time.sleep(.04)
            sql("""SELECT pg_sleep(greatest(0,extract(epoch FROM max(expires_at)-clock_timestamp())))
                   FROM access_purchase_rights WHERE account_id=:'u' AND kind='club'""", u=user)
        return task.result()
