"""Create and reopen a synthetic buyer's order across independent stand projects."""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.request import Request, urlopen
from uuid import uuid4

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


if phase == "seed":
    email, author = account()
    buyer_email, buyer = account()
    output("docker", "exec", "-i", container, "node", "dist/apps/server/author.js", "grant", data=email)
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
    sql("INSERT INTO funnels.contact(bot,id,seen_entry_at) VALUES('controlled','43001',now())")
    operation = str(uuid4())
    author_command("funnels", "broadcast", operationId=operation, recipients=["43001"], text="Практикум")
    assert tick()["outcome"] == "delivered"
    pending = str(uuid4())
    author_command("funnels", "broadcast", operationId=pending, recipients=["43001"], text="После сверки")
    path.write_text(json.dumps(dict(email=email, buyer=buyer_email, material=material, block=block,
                                    asset=asset, locked=locked, course=course, order=order, operation=operation, pending=pending)))
else:
    sample = json.loads(path.read_text())
    _, author = account(sample["email"])
    _, buyer = account(sample["buyer"])
    material, block = sample["material"], sample["block"]
    lesson = f"courses/{sample['course']}/lessons/{material}"
    orders = expect(200, "commerce/orders", session=buyer)[1]
    assert len(orders) == 1 and orders[0]["id"] == sample["order"] and orders[0]["issued"] and orders[0]["payments"] == 1
    restricted = f"courses/{sample['course']}/lessons/{sample['locked']}"
    expect(401, restricted)
    expect(200, restricted, session=buyer)
    expect(200, lesson, session=buyer)
    with urlopen(Request(web + "/api/v1/" + lesson + "/assets/" + sample["asset"], headers={"Cookie":buyer})) as file:
        assert file.read() == b"Synthetic workbook 43"
    audit = video("verify_published")
    assert len(audit) == 1 and audit[0]["available"] and audit[0]["external"] == external
    playback = expect(200, lesson + "/playback/" + block, session=buyer)[1]
    assert playback["embed"] == "https://kinescope.io/embed/" + external
    from recovery_player import play
    play(web, playback, external, clip, os.environ.get("RECOVERY_BROWSER_PROOF"))
    assert video("verify_published", mode="missing")[0]["available"] is False
    # Exercise a full worker pass, then inspect both local delivery sinks.
    output("docker", "exec", container, "node", "--input-type=module", "-e",
           "const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');await processPurchases();process.exit(0)")
    pending = author_command("funnels", "status", operationId=sample["pending"])
    assert pending["deliveries"] == {"pending": 1}
    backlog = json.loads(output("./stand", "reconcile"))
    assert len(backlog) == 1 and backlog[0]["kind"] == "delivery" and backlog[0]["state"] == "pending"
    assert purchase_messages() == 0
    assert tick()["text"] == "После сверки" and tick()["kind"] == "idle"
    assert author_command("funnels", "status", operationId=sample["operation"])["deliveries"] == {"delivered":1}
    assert sql("SELECT count(*) FROM commerce_attempts") == sql("SELECT count(*) FROM commerce_payments") == "1"
