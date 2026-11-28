"""Exercise the owner's catalogue over the public session and a delegated MCP client."""
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

from identity_fixture import account, expect, output, status

email, owner = account()
buyer_email, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)
try:
    item = {"kind": "course", "id": str(uuid4()), "title": "Техника рисунка", "days": None}
    offer = expect(200, "commerce/offers", {"title": item["title"], "amount": 12000, "parts": [item]}, owner)[1]
    orders = [str(uuid4()) for _ in range(27)]
    for order in orders:
        expect(200, "commerce/orders", {"id": order, "offer": offer["id"]}, buyer)
    command = {"action": "list", "query": buyer_email, "status": "awaiting"}
    for session, code in [(None, 401), (buyer, 403)]:
        for protected in [command, {"action": "read", "id": orders[0]},
                          {"action": "refund", "connection": "test", "external_id": "synthetic"},
                          {"action": "recover", "id": orders[0], "email": buyer_email,
                           "idempotencyKey": str(uuid4()), "independentlyVerified": True}]:
            expect(code, "support", protected, session)
    first = expect(200, "support", command, owner)[1]
    assert first["nextCursor"] and len(first["orders"]) < len(orders)
    second = expect(200, "support", {**command, "cursor": first["nextCursor"]}, owner)[1]
    assert [o["id"] for o in first["orders"] + second["orders"]] == list(reversed(orders))
    assert second["nextCursor"] is None
    read = {"action": "read", "id": orders[-1]}
    detail = expect(200, "support", read, owner)[1]
    assert detail["order"]["email"] == buyer_email and detail["payments"] == []
    with TemporaryDirectory() as directory:
        env = {**os.environ, "XDG_CONFIG_HOME": directory}
        fingerprint = subprocess.check_output(["./author-mcp", "setup", status["project"]], env=env, text=True).strip()
        expect(200, "delegation/connect", {"fingerprint": fingerprint}, owner)
        def delegated(*commands):
            replies = subprocess.check_output(["node", "dist/tests/mcp-sdk-client.js"], env=env,
                input="".join(json.dumps(c) + "\n" for c in commands), text=True, timeout=60)
            return [json.loads(line) for line in replies.splitlines()]
        replies = delegated(command, read)
        assert [r["structuredContent"] for r in replies] == [first, detail]
        expect(200, "delegation/revoke", {}, owner)
        denied, = delegated(read)
        assert denied["isError"] and denied["structuredContent"] == {"error": "sign_in_required"}
finally:
    output(*role, "revoke", data=email)
print("PASS", status["revision"], "session and MCP parity, pagination, direct denial and revoked delegation")
