"""Observe fiscal states and support-approved refunds through the running owned stand."""

from secrets import randbelow

from cabinet_fixture import publish_sample_course
from identity_fixture import account, expect, output, sql
from support_bank_fixture import (
    attempt, checkout, container, notify, order_row, purchase, setup, wait,
)

setup()
email, author = account()
_, buyer = account()
_, other = account()
output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email)


def verify():
    document_id = str(1_000_000_000 + randbelow(2_000_000_000))
    refund_document_id = str(3_000_000_000 + randbelow(1_000_000_000))


    def course(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), author)[1]


    def detail(order):
        return expect(200, "support", dict(action="read", id=order), author)[1]


    def refund(payment, session=author, code=200):
        return expect(code, "support", dict(action="refund", connection=payment["connection"],
                                             external_id=payment["reference"]), session)[1]


    course_id = course("create", title="Разбор контрольной покупки")["id"]
    material = course("addLesson", courseId=course_id, version=1, title="Упражнение",
                      text="Учебный пример.", publish=True)["materialId"]
    course("publishProgramme", courseId=course_id, version=2)
    lesson = f"courses/{course_id}/lessons/{material}"

    first = checkout(author, buyer, course_id, 37001, "tbank")
    assert notify(first, "RECEIPT", Type=1, FiscalDocumentNumber=int(document_id),
                  Url=f"https://fiscal.example.test/document/{document_id}") == (200, "OK")
    early = detail(first["order"])
    assert not early["order"]["paid"] and not early["payments"]
    assert len(early["receipts"]) == 1 and early["receipts"][0]["documentId"] == document_id
    expect(403, lesson, session=buyer)
    expect(403, "support", dict(action="read", id=first["order"]), other)
    refund(first, other, 403)
    refund(first, code=404)

    # Two actual charges on the same order provide one set of rights.
    sql("UPDATE commerce_attempts SET status='failed',recheck_order=false WHERE id=:'id'",id=first["attempt"])
    duplicate = attempt(buyer, first["order"], first["amount"], "test")
    assert notify(first) == (200, "OK")
    assert notify(duplicate) == (200, "OK")
    wait(lambda: order_row(buyer, first["order"])["issued"])
    expect(200, lesson, session=buyer)
    assert notify(first, "RECEIPT", Type=1, FiscalDocumentNumber=int(document_id),
                  Url=f"https://fiscal.example.test/document/{document_id}") == (200, "OK")
    assert notify(first, "RECEIPT", Type=1, Success=False, ErrorCode="1") == (200, "OK")
    assert len([r for r in detail(first["order"])["receipts"] if r["documentId"] == document_id]) == 1
    assert len(expect(200, "support", dict(action="list", query=document_id), author)[1]["orders"]) == 1

    second_document = "2" + document_id
    for _ in range(2):
        assert notify(first, "RECEIPT", Type=1, FiscalDocumentNumber=int(second_document),
                      Url=f"https://fiscal.example.test/document/{second_document}") == (200, "OK")
    for document in (document_id, second_document):
        rows = [r for r in detail(first["order"])["receipts"] if r["documentId"] == document]
        assert len(rows) == 1 and rows[0]["url"].endswith("/" + document)
        assert [r["id"] for r in expect(200, "support", dict(action="list", query=document), author)[1]["orders"]] == [first["order"]]

    # A document can be unavailable independently of another issued receipt.
    missing_document = "4"+document_id
    assert notify(first,"RECEIPT",Type=1,Success=False,ErrorCode="1",FiscalDocumentNumber=int(missing_document))==(200,"OK")
    receipts=detail(first["order"])["receipts"]
    assert next(r for r in receipts if r["documentId"]==missing_document)["status"]=="unavailable"
    assert next(r for r in receipts if r["documentId"]==document_id)["status"]=="issued"
    assert any(r["id"]==first["order"] for r in expect(200,"support",dict(action="list",status="receipt_missing",query=missing_document),author)[1]["orders"])
    # Missing receipt eventually shows the unavailable state and can still arrive.
    sql("UPDATE commerce_receipts SET updated_at=now()-interval '2 hours' WHERE connection='test' AND external_id=:'ref' AND kind='payment'",
        ref=duplicate["reference"])
    wait(lambda: any(r["connection"] == "test" and r["status"] == "unavailable"
                     for r in detail(first["order"])["receipts"]))
    late_url="https://fiscal.example.test/document/late-"+document_id
    assert notify(duplicate, state="receipt", receipt=dict(kind="payment",status="issued",id=None,url=late_url))==(200,"OK")
    assert notify(duplicate, state="receipt", receipt=dict(kind="payment", status="issued",
                  id=f"late-{document_id}", url=None)) == (200, "OK")
    rows=detail(first["order"])["receipts"]
    assert any(r["documentId"] == f"late-{document_id}" and r["url"] is None for r in rows)
    assert any(r["documentId"] is None and r["url"]==late_url for r in rows)

    unknown_url="https://fiscal.example.test/document/separate-"+document_id
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="issued",id=None,url=unknown_url))==(200,"OK")
    numbered_url="https://fiscal.example.test/document/another-"+document_id
    numbered_id="another-"+document_id
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="issued",id=numbered_id,url=numbered_url))==(200,"OK")
    receipts=detail(first["order"])["receipts"]
    assert any(r["documentId"] is None and r["url"]==unknown_url for r in receipts)
    assert any(r["documentId"]==numbered_id and r["url"]==numbered_url for r in receipts)
    assert all(r["url"]!=unknown_url for r in receipts if r["documentId"])
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="issued",id=f"late-{document_id}",url=unknown_url))==(200,"OK")
    rows=detail(first["order"])["receipts"]
    assert any(r["documentId"]==f"late-{document_id}" and r["url"]==unknown_url for r in rows)
    assert any(r["documentId"] is None and r["url"]==late_url for r in rows)
    pending_url="https://fiscal.example.test/document/resolved-"+document_id
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="unavailable",id="resolved",url=pending_url))==(200,"OK")
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="issued",id=None,url=pending_url))==(200,"OK")
    assert any(r["documentId"]=="resolved" and r["status"]=="issued" for r in detail(first["order"])["receipts"])
    shared_url="https://fiscal.example.test/document/shared-"+document_id
    for shared_id in ("shared-a","shared-b"):
        assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="unavailable",id=shared_id,url=shared_url))==(200,"OK")
    assert notify(duplicate,state="receipt",receipt=dict(kind="payment",status="issued",id=None,url=shared_url))==(200,"OK")
    rows=[r for r in detail(first["order"])["receipts"] if r["url"]==shared_url]
    assert {r["documentId"]:r["status"] for r in rows}=={None:"issued","shared-a":"unavailable","shared-b":"unavailable"}
    extra = publish_sample_course(author, "Отдельный курс")
    independent = purchase(author, buyer, course_id, 37002, additional_course=extra)
    assert refund(first)["status"] == "confirmed"
    assert refund(first)["status"] == "confirmed"
    refunded_orders = expect(200, "support", dict(action="list", status="refunded", query=first["order"]), author)[1]["orders"]
    assert any(row["id"] == first["order"] and row["issued"] for row in refunded_orders)
    assert notify(first, "RECEIPT", Type=2, FiscalDocumentNumber=int(refund_document_id),
                  Url=f"https://fiscal.example.test/document/{refund_document_id}") == (200, "OK")
    assert any(r["kind"] == "refund" and r["documentId"] == refund_document_id
               for r in detail(first["order"])["receipts"])
    assert order_row(buyer, first["order"])["issued"]
    assert refund(duplicate)["status"] == "confirmed"
    assert order_row(buyer, first["order"])["state"] == "refunded"
    expect(200, lesson, session=buyer)
    assert refund(independent)["status"] == "confirmed"
    expect(403, lesson, session=buyer)

    # A bank-observed refund leaves existing rights in place until support approves.
    observed = purchase(author, buyer, course_id, 37007, "tbank")
    assert notify(observed, "REFUNDED") == (200, "OK")
    assert notify(observed, "REFUNDED") == (200, "OK")
    assert detail(observed["order"])["payments"][0]["refundStatus"] == "observed"
    expect(200, lesson, session=buyer)
    assert refund(observed)["status"] == "confirmed"
    expect(403, lesson, session=buyer)

    # A refund arriving before the charge does not create a payment or issue access.
    early_refund = checkout(author, buyer, course_id, 37008, "tbank")
    assert notify(early_refund, "REFUNDED") == (200, "OK")
    assert notify(early_refund, "REFUNDED") == (200, "OK")
    assert not detail(early_refund["order"])["payments"]
    expect(403, lesson, session=buyer)
    assert notify(early_refund) == (200, "OK")
    assert refund(early_refund)["status"] == "confirmed"
    assert order_row(buyer, early_refund["order"])["state"] == "refunded"

    # The double loses one response after applying Cancel and another before applying it.
    # Worker reconciliation and idempotent replay both converge on the same full refund.
    def refund_events(order, after="0"):
        matches = []
        while True:
            page = expect(200, "events?limit=100&after=" + after, session=author)[1]
            matches.extend(e for e in page["events"] if e["type"] == "refund.confirmed" and e["objects"]["order"] == order)
            after = page["nextCursor"]
            if not page["events"]:
                return matches, after

    for amount in (37003, 37004):
        uncertain = purchase(author, buyer, course_id, amount, "tbank")
        assert refund(uncertain)["status"] == "pending"
        initial, checkpoint = refund_events(uncertain["order"])
        assert not initial
        expect(200, lesson, session=buyer)
        sql("UPDATE commerce_refunds SET checked_at=now()-interval '1 minute' WHERE connection='tbank' AND external_id=:'ref'",
            ref=uncertain["reference"])
        wait(lambda: order_row(buyer, uncertain["order"])["state"] == "refunded")
        reconciled, _ = refund_events(uncertain["order"], checkpoint)
        assert len(reconciled) == 1
        assert notify(uncertain, "REFUNDED") == (200, "OK")
        assert refund_events(uncertain["order"], checkpoint)[0] == reconciled
        expect(403, lesson, session=buyer)

    print("PASS #37", "early, missing, late and repeated receipts; owner approval; multiple charges and purchases; refund reconciliation")


try:
    verify()
finally:
    output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "revoke", data=email)
