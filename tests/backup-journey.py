"""Create and reopen a synthetic buyer's order across independent stand projects."""
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import sys
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from cabinet_fixture import account, bot, expect, output, sql, status, web

phase, exchange = sys.argv[1:]
path = Path(exchange)
container = status["project"] + "-api-1"
external = os.environ["PLAYBACK_TEST_IDS"].split(",")[0]
project = "00000000-0000-4000-8000-000000000033"


def author_command(route, action, **fields):
    return expect(200, route, dict(action=action, **fields), author)[1]


def video(action, mode="normal", **fields):
    command = dict(action=action, materialId=material, blockId=block, **fields)
    payload = dict(command=command, cookie=author, external=external, project=project,
                   encrypted=True, state="done", mode=mode)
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
    assert video("video_start", bytes=15, fingerprint="a"*64, filename="light.mp4")["attempt"]["state"] == "ready"
    edition = author_command("materials", "read", materialId=material)["publication"]
    author_command("courses", "publishLessons", lessons=[dict(materialId=material, version=edition["version"],
                   visibility=dict(open=True, expectedGeneration=edition["generation"]))])
    course = author_command("courses", "create", title="Свет")["id"]
    author_command("courses", "save", courseId=course, version=1, entries=[dict(id=str(uuid4()), materialId=material)])
    author_command("courses", "publishProgramme", courseId=course, version=2)
    offer = expect(200, "commerce/offers", dict(title="Свет", amount=36000,
                   parts=[dict(kind="course", title="Свет", id=course, days=None)]), author)[1]["id"]
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer), buyer)
    fixture = Path("tests/commerce-bank-fixture.mjs").read_text()
    output("docker", "exec", "-i", container, "sh", "-c", "cat > /tmp/bank.mjs", data=fixture)
    output("docker", "exec", "-d", container, "node", "/tmp/bank.mjs")
    output("docker", "exec", container, "node", "-e",
           "fetch('http://localhost:9866/ready').then(r=>{if(!r.ok)process.exit(1)})")
    url = expect(200, "commerce/attempts", dict(order=order, connection="test"), buyer)[1]["url"]
    attempt, reference = url.split("/")[-2:]
    event = json.dumps(dict(id=attempt, reference=reference, amount=36000, currency="RUB", state="paid")).encode()
    profile = dict(line.split("=", 1) for line in Path(os.environ["STAND_BANK_CONFIG_FILE"]).read_text().splitlines())
    signature = hmac.new(profile["TEST_BANK_SECRET"].encode(), event, hashlib.sha256).hexdigest()
    with urlopen(Request(web + "/integrations/payments/test", data=event,
                 headers={"Content-Type":"application/json", "X-Payment-Signature":signature})) as accepted:
        assert accepted.read() == b"OK"
    for _ in range(100):
        if purchase_messages() == 1 and sql("SELECT mail_state FROM commerce_purchases") == "sent":
            break
        time.sleep(.2)
    else:
        raise AssertionError("Письмо о покупке не доставлено")
    sql("INSERT INTO funnels.contact(bot,id,seen_entry_at) VALUES('controlled','43001',now())")
    operation = str(uuid4())
    author_command("funnels", "broadcast", operationId=operation, recipients=["43001"], text="Практикум")
    assert tick()["outcome"] == "delivered"
    path.write_text(json.dumps(dict(email=email, buyer=buyer_email, material=material, block=block,
                                    asset=asset, course=course, order=order, operation=operation)))
else:
    sample = json.loads(path.read_text())
    _, author = account(sample["email"])
    _, buyer = account(sample["buyer"])
    material, block = sample["material"], sample["block"]
    lesson = f"courses/{sample['course']}/lessons/{material}"
    orders = expect(200, "commerce/orders", session=buyer)[1]
    assert len(orders) == 1 and orders[0]["id"] == sample["order"] and orders[0]["issued"] and orders[0]["payments"] == 1
    expect(200, lesson, session=buyer)
    with urlopen(Request(web + "/api/v1/" + lesson + "/assets/" + sample["asset"], headers={"Cookie":buyer})) as file:
        assert file.read() == b"Synthetic workbook 43"
    assert video("video_status")["attempt"]["state"] == "ready"
    playback = expect(200, lesson + "/playback/" + block, session=buyer)[1]
    assert playback["embed"] == "https://kinescope.io/embed/synthetic"
    with urlopen(Request(web + "/integrations/kinescope/v1/authorize",
                 data=json.dumps(dict(id=external, type="vod", token=playback["drm"]["auth"]["token"])).encode(),
                 headers={"Content-Type":"application/json","Authorization":"Basic " + base64.b64encode(b"synthetic:playback").decode()})) as reply:
        assert reply.status == 200
    assert video("video_status", mode="missing")["warning"] == "lookup_unavailable"
    # Exercise a full worker pass, then inspect both local delivery sinks.
    output("docker", "exec", container, "node", "--input-type=module", "-e",
           "const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');await processPurchases();process.exit(0)")
    assert purchase_messages() == 0 and tick()["kind"] == "idle"
    assert author_command("funnels", "status", operationId=sample["operation"])["deliveries"] == {"delivered":1}
    assert sql("SELECT count(*) FROM commerce_attempts") == sql("SELECT count(*) FROM commerce_payments") == "1"
