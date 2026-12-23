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

        sale = checkout(offer)
        parent = subscribe(buyer)
        club = checkout(prepaid)
        # The command runs from the application root, against its compiled JS.
        source = Path(__file__).with_name("prodamus-api.mjs").read_text().replace(
            'from "../apps/', 'from "./dist/apps/')
        def run(**fields):
            return output(*args, "--input-type=module", "-e", source, data=json.dumps(dict(author=author, **fields)))
        assert run(buyer=buyer,sale=sale,club=club).endswith("payform passed")
        assert sql("SELECT state FROM commerce_club_consents WHERE parent_attempt=:'p'",p=parent)=="prepaid"

        _, other = account()
        parent=subscribe(other)
        foreign=checkout(prepaid,other)
        held=run(buyer=other,hold=foreign)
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
        print("Prodamus – курс, клуб, повтор, проверка суммы и полный возврат прошли")
    finally:
        output(*role, "revoke", data=email)


if __name__ == "__main__":
    verify()
