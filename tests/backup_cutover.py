"""Rehearse author API handoff on the synthetic paid lesson in backup-journey."""
from hashlib import sha256
import json
import os
import secrets

from cabinet_fixture import expect, output, sql, status

PUBLISHED = "Практика со светом"
LAST_EDIT = "Свет перед переносом"
AFTER_SWITCH = "Свет после переключения"
RESUMED = "Свет после возврата"


def editor(token, command, expected=200):
    # Use the same loopback API transport as author-mcp. The web editor forwards cookies only.
    reply = json.loads(output("docker", "exec", "-i", status["project"] + "-api-1",
                              "node", "dist/apps/server/delegated-read.js", "material",
                              data=json.dumps(dict(token=token, command=command))))
    assert reply["status"] == expected, (command["action"], reply["status"], expected)
    return reply["view"]


def assert_paid_order(order, buyer):
    rows = expect(200, "commerce/orders", session=buyer)[1]
    assert len(rows) == 1 and rows[0]["id"] == order and rows[0]["issued"] and rows[0]["payments"] == 1


def purchase_state(course, order, buyer):
    assert_paid_order(order, buyer)
    account = expect(200, "account", session=buyer)[1]["accountId"]
    receipt = sql("""SELECT o.offer_id, a.id, p.external_id, p.amount, r.target_id
        FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id
        JOIN commerce_payments p ON p.attempt_id=a.id JOIN commerce_purchases b ON b.order_id=o.id
        JOIN access_purchase_rights r ON r.purchase_id=o.id AND r.account_id=o.account_id
        WHERE o.id=:'order' AND o.account_id=:'buyer' AND b.issued AND p.amount=36000
          AND r.kind='course' AND r.target_id=:'course' AND r.revoked_at IS NULL AND r.expires_at IS NULL""",
        order=order, buyer=account, course=course)
    assert receipt and len(receipt.splitlines()) == 1
    expect(404, "commerce/offers/" + receipt.split("|")[0], session=buyer)
    return receipt


def handoff(phase, private, author, buyer, course, lesson, order):
    # Only the temporary directory holds synthetic credentials. Publish observations separately.
    state_path = private / "editor.json"
    seed = phase == "seed"
    rollback = phase == "rollback"
    read = dict(action="read", materialId=lesson)
    context = expect(200, "delegation/context", session=author)[1]
    assert context["installation"] == status["project"] and not context["connected"]
    block, = expect(200, "materials", read, author)[1]["draft"]["blocks"]
    route = f"courses/{course}/lessons/{lesson}"
    original = expect(200, route, session=buyer)[1]["material"]["blocks"]
    if seed:
        assert original[0]["body"]["text"] == PUBLISHED
        expect(200, "commerce/course-sales", dict(course=course, selling=False), author)
        state = dict(author=context["accountId"], block=block["id"], installations=[], revoked=[],
                     publication=original, receipt=purchase_state(course, order, buyer), versions=[block["version"]])
    else:
        state = json.loads(state_path.read_text())
        assert original == state["publication"]
    assert context["accountId"] == state["author"] and context["installation"] not in state["installations"]
    state["installations"].append(context["installation"])
    before = {"seed": PUBLISHED, "restore": LAST_EDIT, "rollback": AFTER_SWITCH}[phase]
    assert block["id"] == state["block"] and block["body"]["text"] == before
    assert block["version"] == state["versions"][-1] and not block["alternatives"]
    token = secrets.token_urlsafe(32)
    expect(200, "delegation/connect", dict(fingerprint=sha256(token.encode()).hexdigest()), author)
    try:
        after = {"seed": LAST_EDIT, "restore": AFTER_SWITCH, "rollback": RESUMED}[phase]
        body = dict(block["body"], text=after)
        edit = dict(action="edit", materialId=lesson, blockId=block["id"], version=block["version"], body=body)
        for previous in state["revoked"]:
            editor(previous, read, 401)
            editor(previous, edit, 401)
        assert editor(token, read)["draft"]["blocks"] == [block]
        if rollback:
            state["versions"].append(block["version"])
            assert state["versions"] == [1, 2, 3, 3] and len(state["installations"]) == 3
        changed, = editor(token, edit)["draft"]["blocks"]
        assert changed["version"] == block["version"] + 1 and changed["body"] == body
        block = changed
        if not rollback:
            state["versions"].append(block["version"])
    finally:
        expect(200, "delegation/revoke", {}, author)
    state["revoked"].append(token)
    editor(token, read, 401)
    editor(token, dict(edit, version=block["version"]), 401)
    assert expect(200, "materials", read, author)[1]["draft"]["blocks"] == [block]
    assert sql("SELECT count(*) FROM delegation_connections WHERE account_id=:'a'", a=state["author"]) == "0"
    assert purchase_state(course, order, buyer) == state["receipt"]
    expect(401, route)
    published = expect(200, route, session=buyer)[1]
    assert published["material"]["blocks"] == state["publication"]
    assert published["completed"] is rollback
    if folder := os.environ.get("RECOVERY_BROWSER_PROOF"):
        from backup_browser import observe

        result = observe(folder, phase, author, buyer, route, lesson, block, PUBLISHED)
        state.setdefault("browser", []).append(result)
    elif phase == "restore":
        expect(200, route + "/progress", {"completed": True}, buyer)
    if phase == "restore":
        assert expect(200, route, session=buyer)[1]["completed"]
    if rollback:
        report = dict(installations=len(state["installations"]), draftVersions=state["versions"],
                      resumedDraftVersion=block["version"],
                      oldTokensDenied=True, purchaseRetained=True, progressRetained=True,
                      courseSaleClosed=True, publicationUnchanged=True)
        if "browser" in state:
            report["browser"] = state["browser"]
        (private / "cutover.json").write_text(json.dumps(report))
    else:
        state_path.write_text(json.dumps(state))
