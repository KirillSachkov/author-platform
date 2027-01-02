"""Payform contract against the built API and PostgreSQL. No merchant connection."""
from pathlib import Path
import json
from uuid import uuid4

from cabinet_fixture import (accepted_purchase, account, expect, output, publish_sample_course,
                             publish_test_offer, status, sql)
from club_terms_fixture import configure_club
from support_bank_fixture import setup, notify, wait


def verify():
    container = status["project"] + "-api-1"
    setup()
    email, author = account()
    _, buyer = account()
    args = ["docker", "exec", "-i", container, "node"]
    role = [*args, "dist/apps/server/author.js"]
    output(*role, "grant", data=email)
    try:
        configure_club(author)
        course = publish_sample_course(author, "Композиция")
        offer = publish_test_offer(dict(title="Графика", amount=36001, parts=[
            dict(kind="course", title="Композиция", id=course, days=None)
        ]), author)["id"]
        tariff = dict(id=str(uuid4()), amount=31000, months=6, recurring=True,
                      discount=dict(regularAmount=36001, periods=2), notify=False, withPrepayment=True)
        for _ in range(2):
            expect(200, "commerce/tariffs", tariff, author)
        month = dict(id=str(uuid4()), amount=27001, months=1, recurring=True,
                     discount=dict(regularAmount=30001, periods=2), notify=False, withPrepayment=True)
        forever = dict(id=str(uuid4()), amount=300001, months=None, recurring=False, notify=False)
        for command in (month, forever):
            expect(200, "commerce/tariffs", command, author)
        switches = expect(200, "commerce/club-sales", session=author)[1]
        expect(200, "commerce/club-sales", dict(switches, month=True, lifetime=True), author)
        catalog = expect(200, "commerce/offers?plans=2", session=buyer)[1]["offers"]
        terms = [o for o in catalog if any(p.get("months") == 6 for p in o["parts"])]
        assert sorted(o["amount"] for o in terms) == [31000, 36001]
        prepaid = next(o["id"] for o in terms if o["amount"] == 36001)
        def checkout(oid,buyer=buyer):
            order = str(uuid4())
            expect(200, "commerce/orders", dict(id=order, offer=oid), buyer)
            return dict(order=order, connection="prodamus", **accepted_purchase(order, buyer))

        def subscribe(person):
            quote=expect(200,"commerce/offers/"+tariff["id"],session=person)[1]["offers"][0]
            assert quote["methods"]==["tbank"]
            body=checkout(tariff["id"],person)
            consent=dict(mode="recurring-card",offer=tariff["id"],amount=quote["nextAmount"],nextDate=quote["nextDate"])
            url=expect(200,"commerce/attempts",dict(body,connection="tbank",consent=consent),person)[1]["url"]
            parent,ref=url.split("/")[-2:]
            assert notify(dict(connection="tbank",attempt=parent,reference=ref,amount=31000),RebillId=ref)==(200,"OK")
            assert expect(200,"commerce/subscription",session=person)[1]["state"]=="active"
            return parent

        def club_plan(months):
            return next(o for o in catalog for p in o["parts"]
                        if p["kind"] == "club" and p["months"] == months and not p.get("recurring"))
        single = club_plan(1)
        assert (single["amount"], "discount" in single["parts"][0]) == (30001, False)

        sale = checkout(offer)
        parent = subscribe(buyer)
        club = checkout(prepaid)
        # The command runs from the application root, against its compiled JS.
        source = Path(__file__).with_name("prodamus-api.mjs").read_text().replace(
            'from "../apps/', 'from "./dist/apps/')
        def run(**fields):
            return output(*args, "--input-type=module", "-e", source, data=json.dumps(dict(author=author, **fields)))
        assert run(buyer=buyer, sales=[dict(checkout=sale, price="360.01", refund=True),
                                       dict(checkout=club, price="360.01")]).endswith("payform passed")
        assert sql("SELECT state FROM commerce_club_consents WHERE parent_attempt=:'p'",p=parent)=="prepaid"

        _, other = account()
        parent=subscribe(other)
        foreign=checkout(prepaid,other)
        held=run(buyer=other,hold=dict(checkout=foreign,price="360.01"))
        sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'p'", p=parent)
        def workers():
            output(*args,"--input-type=module","-e","""import {processPurchases} from './dist/apps/server/purchases.js';
                for(let i=0;i<3;i++)await processPurchases()""")
        def renewal():
            return sql("SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=:'p'",p=parent)
        workers()
        assert not renewal()
        assert run(buyer=other,close=held).endswith("closed")
        workers()
        renewal_id=wait(renewal)
        def charges():
            events=output("docker","exec",container,"sh","-c",'if test -f "$1"; then cat "$1"; fi',
                          "read-log","/tmp/renewal-"+renewal_id+".jsonl")
            return [json.loads(line)["amount"] for line in events.splitlines() if json.loads(line)["action"]=="charge"]
        assert wait(charges)==[31000]
        workers()
        assert charges()==[31000]
        assert sql("""SELECT count(*) FROM commerce_payments m JOIN commerce_attempts a
                   ON a.id=m.attempt_id WHERE a.order_id IN (:'o',:'c') AND m.connection='prodamus'""",
                   o=sale["order"], c=club["order"]) == "2"
        assert sql("""SELECT count(*) FROM commerce_club_consents s JOIN commerce_attempts a
                   ON a.id=s.parent_attempt WHERE a.order_id=:'o'""", o=club["order"]) == "0"
        assert sql("SELECT count(*) FROM commerce_club_reminders WHERE order_id=:'o'", o=club["order"]) == "1"
        assert sql("SELECT revoked_at IS NOT NULL FROM commerce_purchases WHERE order_id=:'o'", o=sale["order"]) == "t"
        def membership(person):
            return expect(200, "courses/club", session=person)[1]
        def order_of(person, order):
            return next(o for o in expect(200, "commerce/orders?plans=3", session=person)[1] if o["id"] == order)

        # A month by a foreign card, then another one by hand at the regular price.
        _, monthly = account()
        ends = []
        for _ in range(2):
            bought = checkout(single["id"], monthly)
            assert run(buyer=monthly, sales=[dict(checkout=bought, price="300.01")]).endswith("payform passed")
            ends.append(membership(monthly)["expires"])
        assert ends[0] < ends[1]
        assert expect(200, "commerce/subscription", session=monthly)[1] is None
        assert sql("""SELECT count(*) FROM commerce_eligible_club_reminders r JOIN commerce_orders o ON o.id=r.order_id
                   WHERE o.id=:'o' AND r.expires_at>now()+interval '45 days'""", o=bought["order"]) == "1"

        # Access for good, and its full refund recorded by support.
        _, resident = account()
        whole = checkout(forever["id"], resident)
        assert run(buyer=resident, sales=[dict(checkout=whole, price="3000.01")]).endswith("payform passed")
        assert membership(resident)["lifetime"] is True
        _, returned = account()
        back = checkout(forever["id"], returned)
        assert run(buyer=returned, sales=[dict(checkout=back, price="3000.01", refund=True)]).endswith("payform passed")
        assert not membership(returned).get("lifetime")

        # An unpaid link lets the order go by itself. Money that comes later still opens the club.
        _, slow = account()
        unpaid = checkout(single["id"], slow)
        attempt = run(buyer=slow, hold=dict(checkout=unpaid, price="300.01"))
        def age(hours):
            sql("UPDATE commerce_attempts SET created_at=now()-:'h'::interval,checked_at='epoch' WHERE id=:'a'",
                h=f"{hours} hours", a=attempt)
            workers()
            return order_of(slow, unpaid["order"])
        assert age(23)["state"] == "awaiting"
        assert age(25)["state"] == "unknown"
        lapsed = age(31)
        assert (lapsed["state"], lapsed["formEnd"]) == ("failed", "lapsed")
        assert "tbank" in lapsed["methods"]
        assert run(late=dict(attempt=attempt, price="300.01")) == "late"
        assert order_of(slow, unpaid["order"])["state"] == "issued" and membership(slow)["expires"]

        # Money that does not fit the order keeps it until support decides, whatever its age.
        _, puzzled = account()
        odd = checkout(single["id"], puzzled)
        attempt = run(buyer=puzzled, hold=dict(checkout=odd, price="300.01"))
        assert run(misfit=dict(attempt=attempt, price="3.50")) == "misfit"
        sql("UPDATE commerce_attempts SET created_at=now()-interval '40 hours',checked_at='epoch' WHERE id=:'a'", a=attempt)
        workers()
        assert order_of(puzzled, odd["order"])["state"] == "unknown"
        assert run(late=dict(attempt=attempt, price="300.01")) == "late"
        assert order_of(puzzled, odd["order"])["state"] == "issued"

        # It also keeps the saved card from a second charge, until support gives the order up.
        _, member = account()
        parent = subscribe(member)
        odd = checkout(prepaid, member)
        attempt = run(buyer=member, hold=dict(checkout=odd, price="360.01"))
        assert run(misfit=dict(attempt=attempt, price="3.60")) == "misfit"
        sql("UPDATE commerce_attempts SET created_at=now()-interval '40 hours',checked_at='epoch' WHERE id=:'a'", a=attempt)
        sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'p'", p=parent)
        workers()
        assert not renewal()
        assert expect(200, "commerce/subscription?agreements=1", session=member)[1]["foreignOrder"] == odd["order"]
        assert run(buyer=member, close=attempt).endswith("closed")
        given = order_of(member, odd["order"])
        assert (given["state"], given["formEnd"]) == ("failed", "lapsed")
        workers()
        wait(renewal)
        print("Prodamus – курс, месяц с ручным продлением, бессрочный клуб, отказ, истёкшая ссылка, повтор, проверка суммы и полный возврат прошли")
    finally:
        output(*role, "revoke", data=email)


if __name__ == "__main__":
    verify()
