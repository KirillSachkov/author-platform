"""An offline, private handoff rehearsed only against synthetic PostgreSQL data."""

from copy import deepcopy
import json
import subprocess
from uuid import uuid4

from identity_fixture import begin, cookie, decide, expect, prefix, sql, start, status, user

server = status["project"] + "-api-1"
issuer = "https://login.example.test"
old = "800001"
series = str(uuid4())
mail = uuid4().hex + "@example.test"
club = "00000000-0000-4000-8000-000000000040"
cutover = "2024-02-29T12:00:00.000Z"
earlier = "2024-02-01T10:00:00.000Z"


def command(action, snapshot, confirmation=None, error=None):
    value = dict(action=action, snapshot=snapshot)
    if confirmation is not None:
        value["confirmation"] = confirmation
    result = subprocess.run(
        ["docker", "exec", "-i", server, "node", "dist/apps/server/transfer.js"],
        input=json.dumps(value),
        capture_output=True,
        text=True,
        timeout=40,
    )
    assert mail not in result.stdout + result.stderr and str(user) not in result.stderr
    if error is not None:
        assert result.returncode != 0 and result.stderr.strip() == error, (
            result.returncode,
            result.stderr[:110],
        )
        assert not result.stdout
        return
    assert result.returncode == 0 and not result.stderr, (result.returncode, result.stderr[:105])
    return json.loads(result.stdout)


def actor(i):
    return dict(id=i, ref="cabinet-" + i, state="active")


def grant(i, account="first"):
    return dict(
        id=i,
        account=account,
        kind="course",
        target="legacy",
        basis="manual",
        startsAt=earlier,
        expiresAt=None,
        revokedAt=None,
    )


def person(name, n):
    return dict(identity=name, bot=old, telegram=str(n), delivery="allowed")


def totals():
    return sql("""SELECT (SELECT count(*) FROM commerce_orders),(SELECT count(*) FROM commerce_attempts),
      (SELECT count(*) FROM commerce_payments),(SELECT count(*) FROM commerce_club_consents),
      (SELECT count(*) FROM commerce_club_renewals),(SELECT count(*) FROM funnels.delivery),
      (SELECT count(*) FROM funnels.contact),(SELECT count(*) FROM identity.contact_notification)""")


def counts():
    return sql("""SELECT (SELECT count(*) FROM identity."user"),
      (SELECT count(*) FROM identity.telegram_link),(SELECT count(*) FROM access_purchase_rights),
      (SELECT count(*) FROM transfer_history),(SELECT count(*) FROM transfer_ledger)""")


source = dict(
    schema=1,
    series=series,
    revision=1,
    asOf=cutover,
    directory=dict(
        issuer=issuer,
        oldBot=old,
        newBot="controlled",
        accounts=[
            actor("first"),
            actor("second"),
            actor("free"),
            dict(actor("blocked"), state="blocked"),
            actor("mismatch"),
        ],
        logins=[
            dict(account="first", issuer=issuer, subject="s-1", telegram=str(user)),
            dict(account="second", issuer=issuer, subject="s-2", telegram=str(user + 1)),
            dict(account="free", issuer=issuer, subject="s-3", email=mail),
            dict(account="blocked", issuer=issuer, subject="s-4", telegram=str(user + 2)),
            dict(account="mismatch", issuer=issuer, subject="s-5", telegram=str(user + 3)),
        ],
        links=[
            dict(ref="cabinet-first", identity="bot-1", version=9, state="verified"),
            dict(ref="cabinet-mismatch", identity="bot-2", version=2, state="verified"),
        ],
        contacts=[person("bot-1", user), person("bot-2", user + 4), person("visitor", user + 5)],
    ),
    entitlements=dict(
        original="legacy",
        cutover=cutover,
        rights=[
            grant("hand"),
            dict(grant("bought"), basis="purchase", payment="paid"),
            grant("blocked-hand", "blocked"),
        ],
        payments=[dict(id="paid", account="first", state="paid")],
    ),
    destinations=dict(
        courses=[],
        materials=[],
        recordings=[],
        communities=[],
        club=[dict(target=club, chat="-1003802")],
    ),
    progress=[],
)

before = totals()
plan = command("preview", source)
assert len(plan["confirmation"]) == 64
assert [r["source"] for r in plan["buyers"]] == ["first", "second", "free"]
assert [r["source"] for r in plan["buyers"] if r["member"]] == ["first"]
assert plan["notices"]["groups"] == dict(members=["bot-1"], others=["visitor"], excluded=1)
assert {row["reason"] for row in plan["review"]} == {"blocked", "telegram-mismatch", "orphan-right"}
assert plan["unregistered"] == ["visitor"]
initial = counts()
assert command("preview", source) == plan and counts() == initial
command("apply", source, "0" * 64, "transfer_confirmation_changed")
command("preview", dict(source, secret=mail), error="invalid_transfer")
assert counts() == initial and totals() == before
saved = command("apply", source, plan["confirmation"])
assert saved["buyers"] == plan["buyers"] and saved["changes"] == plan["changes"]
applied = counts()
first, second, free = [b["account"] for b in plan["buyers"]]
assert (
    sql(
        """SELECT count(*) FROM identity."user" WHERE id=:'id' AND email=:'m' AND "emailVerified" """,
        id=free,
        m=mail,
    )
    == "1"
)
assert (
    sql(
        """SELECT count(*) FROM identity.telegram_link WHERE telegram_id IN (:'a',:'b',:'c')""",
        a=user + 2,
        b=user + 3,
        c=user + 5,
    )
    == "0"
)


def memberships(who):
    return sql(
        """SELECT count(*),count(DISTINCT purchase_id),count(*) FILTER(WHERE kind='club' AND expires_at IS NULL
          AND starts_at + interval '1 year' < now() AND revoked_at IS NULL)
        FROM access_purchase_rights WHERE account_id=:'id' AND kind IN ('club','community')""",
        id=who,
    )


assert memberships(first) == "2|1|1"
assert memberships(second) == memberships(free) == "0|0|0"
assert totals() == before
again = command("preview", source)
assert again["changes"]["add"] == again["changes"]["replace"] == again["changes"]["remove"] == 0
command("apply", source, again["confirmation"])
assert counts() == applied and totals() == before
proof, token = begin("login")
assert start(user, token)["purpose"] == "login"
decide(user, proof)
session = cookie(expect(200, prefix + "complete", proof)[0])
assert expect(200, "account", session=session)[1]["accountId"] == first

next_source = deepcopy(source)
next_source.update(revision=2, asOf="2024-03-01T00:00:00.000Z")
batch = next_source["entitlements"]
batch["payments"][0]["state"] = "refunded"
for row in batch["rights"][:2]:
    row["revokedAt"] = cutover
batch["rights"].append(grant("new", "second"))
delta = command("preview", next_source)
assert [r["source"] for r in delta["buyers"] if r["member"]] == ["second"]
assert memberships(first) == "2|1|1"
command("apply", next_source, delta["confirmation"])
assert memberships(first) == "0|0|0" and memberships(second) == "2|1|1"
command("preview", source, error="stale_transfer")
command("preview", dict(next_source, asOf="2024-03-02T00:00:00.000Z"), error="stale_transfer")
assert totals() == before
reverse = command("preview-rollback", next_source)
assert reverse["changes"]["preserve"] >= 1
command("rollback", next_source, reverse["confirmation"])
assert memberships(second) == "0|0|0"
assert expect(200, "account", session=session)[1]["accountId"] == first
assert (
    sql("SELECT count(*) FROM identity.\"user\" WHERE id IN (:'a',:'b')", a=free, b=second) == "0"
)
assert totals() == before
print(
    "ok: preview, explicit apply, one membership, repeat, same account, delta, refund and rollback"
)
