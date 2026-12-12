"""Controlled offsite transport and real PostgreSQL recovery of a synthetic purchase."""

import base64
import hashlib
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
from urllib.request import Request, urlopen
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from reliability import Watch, transport
from reliability_source import probe
from reliability_fixture import controlled_telegram
from unittest.mock import patch
import subprocess
from cabinet_fixture import account, expect, output, revision, sql, status, web
from support_bank_fixture import checkout, notify, setup

assert status["project"].startswith("lp-") and os.environ["TEST_LIGHT_STAND"] == "1"
container = status["project"] + "-api-1"
email, author = account()
_, buyer = account()
output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email)


def command(route, action, **fields):
    return expect(200, route, dict(action=action, **fields), author)[1]


material = command("materials", "create", title="Практика света")["id"]
asset = command(
    "materials",
    "upload",
    materialId=material,
    mime="application/octet-stream",
    data=base64.b64encode(b"Workbook 112").decode(),
)["assetId"]
command("materials", "append", materialId=material, body=dict(kind="file", text="Тетрадь", assetId=asset))
course = command("courses", "create", title="Курс света")["id"]
setup()
order = checkout(author, buyer, course, 36000)
assert notify(order) == (200, "OK")
output(
    "docker",
    "exec",
    container,
    "node",
    "--input-type=module",
    "-e",
    "const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');await processPurchases();process.exit(0)",
)
assert (
    sql(
        """SELECT count(*) FROM commerce_purchases u JOIN commerce_attempts a ON a.order_id=u.order_id
              JOIN commerce_payments p ON p.attempt_id=a.id JOIN access_purchase_rights r ON r.purchase_id=u.order_id
              WHERE u.order_id=:'id' AND issued AND p.amount=36000 AND r.revoked_at IS NULL""",
        id=order["order"],
    )
    == "1"
)

assert expect(200, "diagnostics", session=author)[1]["state"] == "missing"
expect(401, "diagnostics")
expect(403, "diagnostics", session=buyer)
token = secrets.token_urlsafe(32)
expect(200, "delegation/connect", dict(fingerprint=hashlib.sha256(token.encode()).hexdigest()), author)
with tempfile.TemporaryDirectory() as scratch:
    root = Path(scratch)
    originals = root / "originals"
    originals.mkdir()
    (originals / "practice.txt").write_text("Синтетический исходник")
    source = root / "source"
    source.write_text('#!/bin/sh\nexec python3 tools/reliability_source.py "$@"\n')
    source.chmod(0o700)
    vault = root / "vault"
    vault.mkdir(mode=0o700)
    os.environ.update(
        RELIABILITY_SOURCE=str(source),
        RELIABILITY_PROJECT=status["project"],
        RELIABILITY_ORIGINALS=str(originals),
        RELIABILITY_AUTHOR_BOT_ID="43",
    )
    watch = Watch(vault, transport(Path("tools/reliability_adapter.py").resolve()), "b" * 64)
    record = watch.capture()
    drill = watch.drill()
    assert drill["restoredRecord"] == record["recordedAt"] and drill["lossSeconds"] <= 900
    messages = []

    receive = controlled_telegram(messages)
    report = watch.monitor(receive)
    assert report["checks"]["backup"] and not report["checks"]["bot"]
    assert messages and "авторский бот" in messages[0]
    with urlopen(
        Request(web + "/api/v1/diagnostics", headers={"Authorization": "Bearer " + token})
    ) as response:
        result = json.load(response)
    assert result == expect(200, "diagnostics", session=author)[1]
    assert result["state"] == "current" and result["report"] == report
    with urlopen(Request(web + "/author/diagnostics", headers={"Cookie": author})) as response:
        page = response.read().decode()
        assert "Восстановленная запись" in page and revision[:12] in page
    if folder := os.getenv("RELIABILITY_BROWSER"):
        session = output("agent-browser", "session", "id", "--scope", "worktree", "--prefix", "recovery112")

        def browser(*args):
            return output("agent-browser", "--namespace", "kirill-agents", "--session", session, *args)

        try:
            for name, value in SimpleCookie(author).items():
                browser("cookies", "set", name, value.value, "--url", web, "--http-only")
            browser("open", web + "/author/settings")
            browser("record", "start", str(Path(folder) / "diagnostics.webm"))
            browser("open", web + "/author/settings")
            browser("click", 'a[href="/author/diagnostics"]')
            browser("wait", "--text", "Восстановленная запись")
            view = browser("snapshot")
            assert revision[:12] in view and "управляемый бот" in view and "900 с" in view
            for width in ("390", "1280"):
                browser("set", "viewport", width, "850")
                assert json.loads(
                    browser("eval", "document.documentElement.scrollWidth <= innerWidth", "--json")
                )["data"]["result"]
                browser("screenshot", str(Path(folder) / ("diagnostics-" + width + ".png")), "--full")
            browser("record", "stop")
        finally:
            browser("close")
    stale = report | dict(checkedAt="2025-01-01T00:00:00Z")
    assert watch.adapter("report", stale)["ok"]
    assert expect(200, "diagnostics", session=author)[1]["state"] == "stale"
    assert watch.adapter("report", report)["ok"]
    expect(200, "delegation/revoke", {}, author)
    try:
        urlopen(Request(web + "/api/v1/diagnostics", headers={"Authorization": "Bearer " + token}))
        raise AssertionError("Revoked access")
    except HTTPError as denied:
        assert denied.code == 401
    # Exercise live queue queries in the disposable DB. Only the absent background
    # processes and Telegram transport are controlled in these failure cases.
    services = status["services"] | dict(worker="healthy", telegram="healthy")
    check_output = subprocess.check_output

    def docker(argv, **kwargs):
        if argv[:2] == ["docker", "logs"] and argv[-1].endswith(("-worker-1", "-telegram-1")):
            return b""
        return check_output(argv, **kwargs)

    def observe():
        with patch("subprocess.check_output", side_effect=docker):
            reading = probe(status | dict(services=services), status["project"])
        return watch.monitor(receive, reading)["checks"]

    before = observe()
    assert all(before[key] for key in ["payments", "access", "mail", "video"])
    faults = {
        "payments": (
            "платежи",
            "UPDATE commerce_attempts SET recheck_order=true, created_at=now()-interval '11 minutes'",
        ),
        "access": ("права", "UPDATE commerce_purchases SET issued=false, paid_at=now()-interval '6 minutes'"),
        "mail": (
            "почта",
            "UPDATE commerce_purchases SET mail_state='pending', paid_at=now()-interval '16 minutes'",
        ),
        "video": (
            "видео",
            """INSERT INTO materials_video_uploads(material,block,project,filename,bytes,fingerprint,state)
           VALUES(:'material',gen_random_uuid(),gen_random_uuid(),'fixture.webm',1,repeat('a',64),'rejected')""",
        ),
    }
    for key, (label, statement) in faults.items():
        messages.clear()
        sql(statement, material=material)
        assert observe()[key] is False and len(messages) == 1 and label in messages[0], key
    print(
        json.dumps(
            dict(
                revision=revision,
                provider="controlled",
                queueAlerts=list(faults),
                report=report,
                amount=36000,
                payments=1,
                rights=1,
                attachment=True,
                original=True,
                revoked=True,
            )
        )
    )
