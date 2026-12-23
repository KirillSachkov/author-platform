"""Public checkout must reject any component the learner cannot open."""
from uuid import uuid4

from cabinet_fixture import account, accepted_purchase, expect, publish_test_offer, sql
from support_bank_fixture import checkout, notify, process_purchases


def check_delivery(owner, buyer):
    def course(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), owner)[1]

    def component(kind="course", target=None):
        return dict(kind=kind, id=target or str(uuid4()), title="Рисунок", days=None)

    def rejected(*parts):
        offer = publish_test_offer(dict(title="Рисунок", parts=parts, amount=10200), owner)
        order = str(uuid4())
        expect(200, "commerce/orders", dict(id=order, offer=offer["id"]), buyer)
        request = dict(order=order, connection="test", **accepted_purchase(order, buyer))
        expect(409, "commerce/attempts", request, buyer)
        assert sql("SELECT count(*) FROM commerce_attempts WHERE order_id=:'o'", o=order) == "0"

    rejected(component())
    rejected(component("community"))
    draft = course("create", title="Рисунок")["id"]
    item = component(target=draft)
    rejected(item)
    lesson = course("addLesson", courseId=draft, version=1, title="Штрих", text="Тест", publish=False)
    course("publishProgramme", courseId=draft, version=2)
    rejected(item)
    course("publishLessons", lessons=[dict(materialId=lesson["materialId"], version=1)])
    rejected(item, component())
    rejected(item, component("community"))

    paid = checkout(owner, buyer, draft, 10200)
    assert notify(paid) == (200, "OK")
    # Simulate a damaged historical snapshot in the isolated worker queue.
    order = paid["order"]
    sql("UPDATE commerce_orders SET parts='[]' WHERE id=:'o'", o=order)
    process_purchases()
    assert sql("SELECT NOT issued AND issue_after>now() FROM commerce_purchases WHERE order_id=:'o'", o=order) == "t"
    _, other = account()
    second = checkout(owner, other, draft, 10200)
    assert notify(second) == (200, "OK")
    process_purchases()
    assert sql("SELECT issued FROM commerce_purchases WHERE order_id=:'o'", o=second["order"]) == "t"
    sql("""UPDATE commerce_orders SET parts=jsonb_set(
      (SELECT f.parts FROM commerce_offers f WHERE f.id=commerce_orders.offer_id),
      '{0,id}', to_jsonb(gen_random_uuid())) WHERE id=:'o';
      UPDATE commerce_purchases SET issue_after='epoch' WHERE order_id=:'o'""",o=order)
    process_purchases()
    assert sql("SELECT NOT issued AND issue_after>now() FROM commerce_purchases WHERE order_id=:'o'",o=order)=="t"
    assert sql("SELECT count(*) FROM access_purchase_rights WHERE purchase_id=:'o'",o=order)=="0"
    sql("""UPDATE commerce_purchases SET issue_after='epoch' WHERE order_id=:'o';
           UPDATE commerce_orders o SET parts=f.parts FROM commerce_offers f
           WHERE o.id=:'o' AND f.id=o.offer_id""", o=order)
    process_purchases()
    assert sql("SELECT issued FROM commerce_purchases WHERE order_id=:'o'", o=order) == "t"
    expect(200, f"courses/{draft}/lessons/{lesson['materialId']}", session=buyer)


def check_tariff(owner, buyer):
    first = dict(id=str(uuid4()), amount=42100, months=1, recurring=True, notify=False)
    expect(200, "commerce/tariffs", first, owner)
    offer = dict(title="Клуб рисунка", amount=42300, parts=[
        dict(kind="club", id="00000000-0000-4000-8000-000000000040", title="Мастерская", days=None, months=1)])
    second = publish_test_offer(offer, owner)
    expect(404, "commerce/offers/" + first["id"], session=buyer)
    current = expect(200, "commerce/offers/" + second["id"], session=buyer)[1]["offers"][0]
    assert current["title"] == offer["title"] and current["amount"] == current["nextAmount"] == offer["amount"]
    expect(200, "commerce/tariffs", dict(first, id=str(uuid4())), owner)
    expect(404, "commerce/offers/" + second["id"], session=buyer)
