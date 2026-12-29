"""Records that the finished transfer left in the database. Synthetic data only."""

import hashlib
import hmac
import json
from uuid import uuid4

from identity_fixture import sql

club = "00000000-0000-4000-8000-000000000040"
titles = dict(
    club="Клуб по праву на курс",
    community="Сообщество по прежним условиям",
    course="Курс по прежним условиям",
)


def moved_buyer(telegram):
    """A cabinet that exists although nobody has signed in to it yet."""
    buyer = str(uuid4())
    sql(
        """INSERT INTO identity."user"(id,name,"emailVerified","createdAt","updatedAt",transfer_stamp)
             VALUES(:'id','',false,now(),now(),gen_random_uuid());
           INSERT INTO identity.imported_buyer(account_id) VALUES(:'id');
           INSERT INTO identity.telegram_link(bot,telegram_id,account_id,transfer_stamp)
             VALUES('controlled',:'person',:'id',gen_random_uuid())""",
        id=buyer,
        person=telegram,
    )
    return buyer


def moved_rights(buyer, since, *rights, cohort=False):
    """One basis of access: every (kind, target) of it shares the purchase id."""
    basis = str(uuid4())
    for kind, target in rights:
        sql(
            """INSERT INTO access_purchase_rights
                 (purchase_id,account_id,kind,target_id,starts_at,cohort_cutover,migration_title,transfer_stamp)
               VALUES(:'basis',:'id',:'kind',:'target',:'since',
                 CASE WHEN :'cohort'='1' THEN :'since'::timestamptz END,:'title',gen_random_uuid())""",
            basis=basis,
            id=buyer,
            kind=kind,
            target=target,
            since=since,
            title=titles[kind],
            cohort=int(cohort),
        )


def moved_club(buyer, since):
    moved_rights(buyer, since, ("club", club), ("community", club), cohort=True)


def finished_transfer(snapshot):
    """The digest is the one the roster command compares with its snapshot."""
    seed = sql("SELECT seed FROM transfer_state")
    text = json.dumps(
        [snapshot["series"], snapshot],
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    sql(
        """UPDATE transfer_state SET series=:'series',revision=:'revision',digest=:'digest',
             as_of=:'at',reversed=false""",
        series=snapshot["series"],
        revision=snapshot["revision"],
        digest=hmac.new(seed.encode(), text.encode(), hashlib.sha256).hexdigest(),
        at=snapshot["asOf"],
    )
