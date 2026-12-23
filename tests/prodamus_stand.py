"""Payform contract against the built API and PostgreSQL. No merchant connection."""
from pathlib import Path
import json
from uuid import uuid4

from cabinet_fixture import (accepted_purchase, account, expect, output, publish_sample_course,
                             publish_test_offer, status, sql)
from club_terms_fixture import configure_club


def verify():
    container = status["project"] + "-api-1"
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
        def checkout(oid):
            order = str(uuid4())
            expect(200, "commerce/orders", dict(id=order, offer=oid), buyer)
            return dict(order=order, connection="prodamus", **accepted_purchase(order, buyer))

        sale, club = checkout(offer), checkout(prepaid)
        source = Path(__file__).with_name("prodamus-api.mjs").read_text()
        result = output(*args, "--input-type=module", "-e", source, data=json.dumps(
            dict(buyer=buyer, author=author, sale=sale, club=club, recurring=tariff["id"])))
        assert result.endswith("payform passed"), result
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
