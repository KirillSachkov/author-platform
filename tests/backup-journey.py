"""Create and reopen a synthetic buyer's order across independent stand projects."""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.request import Request, urlopen
from uuid import uuid4

from backup_cutover import assert_paid_order, handoff
from backup_commerce_queue import assert_commerce_queue, assert_manual_reminder, seed_commerce_queue, wait_commerce_due
from backup_identity_queue import assert_identity_queue, seed_identity_queue
from backup_media_community_queue import assert_media_community, seed_media_community
from club_terms_fixture import configure_club, agree
from cabinet_fixture import account, bot, expect, output, sql, status, web

phase, exchange = sys.argv[1:]
path = Path(exchange)
container = status["project"] + "-api-1"
external = os.environ["PLAYBACK_TEST_IDS"].split(",")[0]
clip = Path("tests/fixtures/recovery.webm").read_bytes()
project = "00000000-0000-4000-8000-000000000033"


def author_command(route, action, **fields):
    return expect(200, route, dict(action=action, **fields), author)[1]


def video(action, mode="normal", **fields):
    command = dict(action=action, materialId=material, blockId=block, **fields)
    payload = dict(command=command, cookie=author, external=external, project=project,
                   encrypted=True, state="done", mode=mode, embed="https://kinescope.io/embed/" + external)
    result = json.loads(output("docker", "exec", "-i", "-w", "/app/dist/apps", container,
                               "node", "--input-type=module", "-e", Path("tests/video-provider-fixture.mjs").read_text(),
                               data=json.dumps(payload)))
    assert result["code"] == 200 and result["reads"] > 0
    return json.loads(result["body"])


def tick():
    return json.loads(output("docker", "exec", bot, "node", "dist/apps/telegram/controlled.js", "tick"))


def purchase_messages():
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as reply:
        return sum(m["Subject"] == "Покупка доступна" for m in json.load(reply)["messages"])


def bank_calls():
    raw = output("docker", "exec", container, "sh", "-c",
                 "if test -f /tmp/bank-submissions.jsonl; then cat /tmp/bank-submissions.jsonl; fi")
    return [json.loads(line) for line in raw.splitlines()]


def start_monthly_renewal(author):
    from support_bank_fixture import notify, wait
    _, member = account()
    amount = 43000
    club = "00000000-0000-4000-8000-000000000040"
    offer = expect(200, "commerce/offers", dict(title="Практика", amount=amount,
                   parts=[dict(kind="club", id=club, title="Клуб", months=1, days=None)]), author)[1]
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer["id"]), member)
    quote = expect(200, "commerce/offers/" + offer["id"], session=member)[1]["offers"][0]
    consent = dict(mode="monthly-card", amount=amount, nextDate=quote["nextDate"])
    result = expect(200, "commerce/attempts", agree(member, dict(order=order, connection="tbank", consent=consent)), member)[1]
    parent, reference = result["url"].split("/")[-2:]
    payment = dict(connection="tbank", attempt=parent, amount=amount, reference=reference)
    assert notify(payment, RebillId=reference) == (200, "OK")
    sql("UPDATE commerce_club_consents SET next_due=now() WHERE parent_attempt=:'id'", id=parent)
    child = wait(lambda: sql("""SELECT r.attempt_id FROM commerce_club_renewals r
        JOIN commerce_payments p ON p.attempt_id=r.attempt_id WHERE r.parent_attempt=:'id' AND r.stage='closed'""", id=parent))
    calls = bank_calls()
    assert [e["order"] for e in calls if e.get("initiator") == "R"] == [child]
    charged = sql("SELECT external_id FROM commerce_payments WHERE attempt_id=:'id'", id=child)
    assert [e["payment"] for e in calls if e["path"] == "/v2/Charge"] == [charged]
    wait(lambda: sql("SELECT count(*) FROM commerce_purchases WHERE mail_state='sent'") == "3")
    return dict(parent=parent, child=child, calls=calls)


def replay_monthly_renewal(period):
    profile = path.parent / "bank.env"
    # Deliver the same due instant again, using the recovered consent and bank references.
    sql("""UPDATE commerce_club_consents s SET next_due=r.due FROM commerce_club_renewals r
           WHERE s.parent_attempt=r.parent_attempt AND r.attempt_id=:'child'""", child=period["child"])
    script = """const {processRenewal}=await import('./dist/apps/server/modules/commerce/index.js');
                await processRenewal(); await processRenewal(); process.exit(0)"""
    # Compose removes the outer quotes from the synthetic JSON. docker exec
    # reads env files literally, so supply this setting in its decoded form.
    values = dict(line.split("=", 1) for line in profile.read_text().splitlines())
    groups = json.loads(values["COMMUNITY_SETTINGS"].strip("'"))
    output("docker", "exec", "--env-file", profile, "--env", "COMMUNITY_SETTINGS=" + json.dumps(groups),
           container, "node", "--input-type=module", "-e", script)
    assert bank_calls() == [], "Банк получил повторный Init или Charge"
    assert sql("SELECT count(*) FROM commerce_club_renewals WHERE parent_attempt=:'id'", id=period["parent"]) == "1"
    assert sql("SELECT count(*) FROM commerce_payments WHERE attempt_id=:'id'", id=period["child"]) == "1"
    return dict(before=period["calls"], replay=bank_calls())


if phase == "seed":
    email, author = account()
    buyer_email, buyer = account()
    output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email)
    configure_club(author)
    material = author_command("materials", "create", title="Лаборатория света")["id"]
    asset = author_command("materials", "upload", materialId=material, mime="application/octet-stream",
                           data=base64.b64encode(b"Synthetic workbook 43").decode())["assetId"]
    author_command("materials", "append", materialId=material, body=dict(kind="file", text="Тетрадь", assetId=asset))
    block = author_command("materials", "append", materialId=material,
                           body=dict(kind="video", text="Свет"))["draft"]["blocks"][-1]["id"]
    assert video("video_start", bytes=len(clip), fingerprint=hashlib.sha256(clip).hexdigest(), filename="light.webm")["attempt"]["state"] == "ready"
    edition = author_command("materials", "read", materialId=material)["publication"]
    author_command("courses", "publishLessons", lessons=[dict(materialId=material, version=edition["version"],
                   visibility=dict(open=True, expectedGeneration=edition["generation"]))])
    course = author_command("courses", "create", title="Свет")["id"]
    author_command("courses", "save", courseId=course, version=1, entries=[dict(id=str(uuid4()), materialId=material)])
    locked = author_command("courses", "addLesson", courseId=course, version=2,
                            title="Закрытая практика", text="Практика со светом", publish=True)["materialId"]
    author_command("courses", "publishProgramme", courseId=course, version=3)
    from support_bank_fixture import purchase, setup, wait
    setup()
    order = purchase(author, buyer, course, 36000)["order"]
    wait(lambda: purchase_messages() == 1 and sql("SELECT mail_state FROM commerce_purchases") == "sent")
    period = start_monthly_renewal(author)
    sql("INSERT INTO funnels.contact(bot,id,seen_entry_at,subscribed_at) VALUES('controlled','43001',now(),now())")
    operation = str(uuid4())
    from approved_message import broadcast
    broadcast(author, operationId=operation, recipients=["43001"], text="Практикум")
    assert tick()["outcome"] == "delivered"
    pending = str(uuid4())
    broadcast(author, operationId=pending, recipients=["43001"], text="После сверки")
    delivery = sql("UPDATE funnels.delivery SET due_at=now()+interval '1 day' WHERE operation_id=:'op' RETURNING id", op=pending)
    notification = str(uuid4())
    sql("INSERT INTO identity.contact_notification VALUES(:'id','delayed@example.test',now()+interval '1 day')", id=notification)
    media_community = seed_media_community(author)
    identity_queue = seed_identity_queue(expect(200, "account", session=buyer)[1]["accountId"], order, author)
    handoff(phase, path.parent, author, buyer, course, locked, order)
    commerce_queue = seed_commerce_queue(period)
    path.write_text(json.dumps(dict(commerceQueue=commerce_queue, identityQueue=identity_queue, mediaCommunity=media_community, email=email, buyer=buyer_email, material=material, block=block,
                                    asset=asset, locked=locked, course=course, order=order, operation=operation, pending=pending, delivery=delivery, notification=notification, period=period)))
elif phase == "rollback":
    sample = json.loads(path.read_text())
    _, author = account(sample["email"])
    _, buyer = account(sample["buyer"])
    handoff(phase, path.parent, author, buyer, sample["course"], sample["locked"], sample["order"])
    assert sql("SELECT count(*) FROM commerce_attempts") == sql("SELECT count(*) FROM commerce_payments") == "3"
else:
    assert phase == "restore"
    sample = json.loads(path.read_text())
    from support_bank_fixture import setup
    setup(path.parent / "bank.env")
    wait_commerce_due(sample["commerceQueue"])
    backlog = json.loads(output("./stand", "reconcile"))
    jobs = {(row["kind"], row["id"], row["state"]) for row in backlog}
    assert_commerce_queue(sample["commerceQueue"], backlog, bank_calls())
    assert_media_community(sample["mediaCommunity"], backlog)
    assert_identity_queue(sample["identityQueue"], jobs)
    assert ("delivery", sample["delivery"], "pending") in jobs, backlog
    assert ("contact-mail", sample["notification"], "scheduled") in jobs, backlog
    def snapshot(rows):
        return sorted(json.dumps(row, sort_keys=True) for row in rows)
    assert snapshot(backlog) == snapshot(json.loads(output("./stand", "reconcile")))
    assert not bank_calls()
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as reply:
        assert json.load(reply)["total"] == 0
    (path.parent / "restored-queue.json").write_text(json.dumps(backlog))
    _, author = account(sample["email"])
    _, buyer = account(sample["buyer"])
    material, block = sample["material"], sample["block"]
    lesson = f"courses/{sample['course']}/lessons/{material}"
    assert_paid_order(sample["order"], buyer)
    restricted = f"courses/{sample['course']}/lessons/{sample['locked']}"
    expect(401, restricted)
    expect(200, restricted, session=buyer)
    expect(200, lesson, session=buyer)
    with urlopen(Request(web + "/api/v1/" + lesson + "/assets/" + sample["asset"], headers={"Cookie":buyer})) as file:
        assert file.read() == b"Synthetic workbook 43"
    audit = video("verify_published")
    assert any(row["external"] == external and row["available"] for row in audit)
    playback = expect(200, lesson + "/playback/" + block, session=buyer)[1]
    assert playback["embed"] == "https://kinescope.io/embed/" + external
    from recovery_player import play
    play(web, lesson, block, buyer, playback, external, clip, os.environ.get("RECOVERY_BROWSER_PROOF"))
    assert any(row["external"] == external and not row["available"] for row in video("verify_published", mode="missing"))
    calls = replay_monthly_renewal(sample["period"])
    (path.parent / "bank-replay.json").write_text(json.dumps(calls))
    pending = author_command("funnels", "status", operationId=sample["pending"])
    assert pending["deliveries"] == {"pending": 1}
    assert tick()["kind"] == "idle"
    assert purchase_messages() == 0
    with urlopen(status["mailboxUrl"] + "/api/v1/messages") as reply:
        assert all(r["Address"] != "delayed@example.test" for m in json.load(reply)["messages"] for r in m["To"])
    assert author_command("funnels", "status", operationId=sample["operation"])["deliveries"] == {"delivered":1}
    assert sql("SELECT count(*) FROM commerce_attempts") == sql("SELECT count(*) FROM commerce_payments") == "3"
    assert_manual_reminder(sample["commerceQueue"])
    handoff(phase, path.parent, author, buyer, sample["course"], sample["locked"], sample["order"])
