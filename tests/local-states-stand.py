"""Every buyer situation of the stand panel, read back from the public API."""
import json
from http.cookies import SimpleCookie
from cabinet_fixture import expect, sql


def choose(state):
    headers, _ = expect(200, "auth/local-role", {"role": state})
    cookies = SimpleCookie()
    for item in headers.get_all("Set-Cookie", []):
        cookies.load(item)
    session = "; ".join(f"{key}={item.value}" for key, item in cookies.items() if item.value)
    return session, expect(200, "account", session=session)[1]


def read(session):
    club = expect(200, "courses/cabinet", session=session)[1]["club"]
    subscription = expect(200, "commerce/subscription", session=session)[1]
    telegram = expect(200, "auth/telegram/link", session=session)[1]["telegramId"]
    orders = expect(200, "commerce/orders", session=session)[1]
    return dict(member=bool(club["expires"]), former=bool(club["previous"]),
                renewal=subscription and subscription["state"], telegram=telegram is not None,
                paid=sum(order["paid"] for order in orders))


def situation(member=False, former=False, renewal=None, telegram=False, paid=0):
    return dict(member=member, former=former, renewal=renewal, telegram=telegram, paid=paid)


expected = {
    "new": situation(),
    "telegram": situation(telegram=True),
    "club": situation(member=True, former=True, paid=1),
    "renewing": situation(member=True, former=True, renewal="active", telegram=True, paid=1),
    "ending": situation(member=True, former=True, renewal="cancelled", telegram=True, paid=1),
    "ended": situation(former=True, telegram=True, paid=1),
    "declined": situation(former=True, renewal="declined", telegram=True, paid=1),
}
courses = sql("SELECT count(*) FROM catalogue_programmes WHERE published IS NOT NULL") != "0"
if courses:
    expected["course"] = situation(paid=1)
else:
    assert expect(409, "auth/local-role", {"role": "course"})[1]["error"] == "no_published_course"

accounts = {}
for state, wanted in expected.items():
    session, account = choose(state)
    accounts[state] = account["accountId"]
    assert (account["email"] is None) == (state == "telegram"), state
    assert account["accountId"].startswith(f"local-{state}-"), state
    assert read(session) == wanted, (state, read(session))
    expect(403, "author", session=session)

# What was done while checking a page does not stay for the next choice.
session, _ = choose("renewing")
subscription = expect(200, "commerce/subscription", session=session)[1]["id"]
sql("UPDATE commerce_club_consents SET state='cancelled',stopped_at=now() WHERE parent_attempt=:'id'", id=subscription)
session, account = choose("renewing")
assert account["accountId"] == accounts["renewing"] and read(session) == expected["renewing"]

# An account that got its own contacts is left as it is, the panel takes a fresh one.
sql("""INSERT INTO identity.telegram_link(bot,telegram_id,account_id)
SELECT bot,'9100000000001',:'id' FROM identity.telegram_link WHERE account_id=:'known' ON CONFLICT DO NOTHING""",
    id=accounts["new"], known=accounts["telegram"])
try:
    session, account = choose("new")
    assert account["accountId"] != accounts["new"] and read(session) == expected["new"]
finally:
    sql("DELETE FROM identity.telegram_link WHERE account_id=:'id'", id=accounts["new"])

# The same goes for a replaced Telegram, a place in the waiting list and money:
# a refused card, a refund or another order stay with the old copy.
renewing = accounts["renewing"]
number = sql("SELECT telegram_id FROM identity.telegram_link WHERE account_id=:'id'", id=renewing)
attempt = "SELECT a.id FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id WHERE o.account_id=:'id' AND a.status='paid'"
left_behind = [
    ("UPDATE identity.telegram_link SET telegram_id='9100000000002' WHERE account_id=:'id'",
     f"UPDATE identity.telegram_link SET telegram_id='{number}' WHERE account_id=:'id'"),
    ("INSERT INTO commerce_club_waitlist(account_id) VALUES (:'id')",
     "DELETE FROM commerce_club_waitlist WHERE account_id=:'id'"),
    (f"INSERT INTO commerce_card_refusals(parent_attempt,source) SELECT id,'cabinet' FROM ({attempt}) a",
     f"DELETE FROM commerce_card_refusals WHERE parent_attempt IN ({attempt})"),
    (f"INSERT INTO commerce_refunds(connection,external_id,attempt_id,status) SELECT 'test','stand-check',id,'pending' FROM ({attempt}) a",
     f"DELETE FROM commerce_refunds WHERE attempt_id IN ({attempt})"),
    ("""INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
     SELECT gen_random_uuid(),account_id,email,offer_id,'Проверка стенда',amount,currency,parts FROM commerce_orders WHERE account_id=:'id'""",
     "DELETE FROM commerce_orders WHERE account_id=:'id' AND title='Проверка стенда'"),
]
for leave, clear in left_behind:
    sql(leave, id=renewing)
    try:
        session, account = choose("renewing")
        assert account["accountId"] != renewing and read(session) == expected["renewing"], leave
    finally:
        sql(clear, id=renewing)
    assert choose("renewing")[1]["accountId"] == renewing

# No worker may take these payments: the terminal is unknown and no card is saved.
own = json.dumps(list(accounts.values()))
assert sql("""SELECT count(*) FROM commerce_club_consents
WHERE account_id IN (SELECT jsonb_array_elements_text(:'own'::jsonb))
AND (terminal<>'stand' OR rebill_id IS NOT NULL OR NOT declined_notified)""", own=own) == "0"
assert sql("""SELECT count(*) FROM commerce_support_messages m JOIN commerce_orders o ON o.id=m.order_id
WHERE o.account_id IN (SELECT jsonb_array_elements_text(:'own'::jsonb))""", own=own) == "0"
print("PASS: buyer situations, repeated choice, changed account, left payments and silent sales" +
      ("" if courses else ". One course skipped: nothing is published"))
