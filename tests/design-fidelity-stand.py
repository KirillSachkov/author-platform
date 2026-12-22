"""Compare the running stand with the design on one exact revision.

Needs a fresh stand with the controlled bank, the controlled Telegram targets of
tests/design/seed.mjs and one synthetic Kinescope project. Node packages playwright,
pixelmatch and pngjs are taken from DESIGN_TOOLS and stay outside the product.
"""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import subprocess
import sys

if "--prepare-profile" in sys.argv:
    targets = subprocess.check_output(
        ["node", "--input-type=module", "-e",
         "import('./tests/design/seed.mjs').then(s=>console.log(JSON.stringify(s.communityTargets)))"], text=True)
    with Path(sys.argv[sys.argv.index("--prepare-profile") + 1]).open("a") as profile_file:
        # The board shows one way to pay.
        profile_file.write("BANK_DISABLED_METHODS=tbank\n")
        profile_file.write("COMMUNITY_SETTINGS='" + json.dumps(dict(targets=json.loads(targets), introductions={}),
                                                                 ensure_ascii=False) + "'\n")
    sys.exit(0)

from cabinet_fixture import configure_purchase, account, expect, output, revision, sql, status, web
from club_terms_fixture import configure_club
from community_purchase import start_provider_state, wait
from design_fixture import STATEMENTS
from design_accepted import accepted_web
from support_bank_fixture import attempt, notify, order_row, setup

project = "00000000-0000-4000-8000-000000000034"
club = "00000000-0000-4000-8000-000000000040"
folder = Path(".evidence") / ("stand-" + revision) / "design"
folder.mkdir(parents=True, exist_ok=True)
tools = os.environ["DESIGN_TOOLS"]
setup()
prices = {}
members = {f"{chat}:{person}": "member" for chat in ("-1003801", "-1003802") for person in (7001, 7002, 7003, 7004, 7006)}
members["-1003801:7005"] = "outside"
members["-1003802:7005"] = "outside"
start_provider_state(dict(members=members, events=[]))
cookies = {}
for role in ("author", "new", "empty", "bought", "learner", "member", "joined", "lapsed"):
    cookies[role] = account(role + "@example.test")[1]
grant = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*grant, "grant", data="author@example.test")
configure_club(cookies["author"])


def apply(request):
    if "configureOffer" in request:
        configure_purchase(request["configureOffer"],request["amount"],cookies["author"])
        return True
    if "sql" in request:
        rows = sql(STATEMENTS[request["sql"]], **{k: str(v) for k, v in request["values"].items()})
        return [line.split("|") for line in rows.splitlines()]
    from uuid import uuid4
    order = str(uuid4())
    buyer = cookies[request["role"]]
    expect(200, "commerce/orders", dict(id=order, offer=request["purchase"]), buyer)
    amount = next(o["amount"] for o in expect(200, "commerce/orders", session=buyer)[1] if o["id"] == order)
    assert notify(attempt(buyer, order, amount, "test")) == (200, "OK")
    if os.getenv("TEST_LIGHT_STAND") == "1":
        # The light stand has no background worker.
        output("docker", "exec", status["project"] + "-api-1", "node", "--input-type=module", "-e",
               "import {processPurchases} from './dist/apps/server/modules/commerce/index.js'; await processPurchases()")
    wait(lambda: order_row(buyer, order)["issued"])
    return order


def node(stage, facts=None):
    config = dict(web=web, cookies=cookies, clubId=club, project=project, stage=stage, facts=facts)
    with subprocess.Popen(["node", "tests/design/stand.mjs", json.dumps(config)], text=True,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        for line in child.stdout:
            message = json.loads(line)
            if "result" in message:
                return message["result"]
            child.stdin.write(json.dumps(apply(message)) + "\n")
            child.stdin.flush()
    raise AssertionError("The fixture stopped before its result")


# CI runs the parts beside each other, each on its own fresh stand. Every part prepares the same data.
# "other" is whatever the first three do not name, so a new comparison is never left out.
part = sys.argv[sys.argv.index("--part") + 1] if "--part" in sys.argv else None
if part not in (None, "learner", "buyer-1", "buyer-2", "other"):
    raise SystemExit("Unknown part: " + part)


def run(script, name, *args):
    if part:
        owner, _, half = part.partition("-")
        if owner != (name if name in ("learner", "buyer") else "other"):
            return
        if half:
            args += ("--shard", half + "/2")
    subprocess.run(["node", "tests/design/" + script, "--app", web, "--fixture", str(fixture),
                    "--out", str(folder / name), "--tools", tools, *args], check=True)


# Session cookies stay in a private file outside the evidence.
fixture = Path(os.environ.get("DESIGN_FIXTURE", "/tmp/design-fixture-" + revision + ".json"))
facts = dict(node("readers"), cookies=cookies)
fixture.touch(mode=0o600, exist_ok=True)
fixture.write_text(json.dumps(facts))
with ExitStack() as cleanup:
    if "--seed-only" in sys.argv:
        sys.exit(0)
    cleanup.callback(fixture.unlink, missing_ok=True)
    os.environ["DESIGN_ACCEPTED_WEB"], os.environ["DESIGN_ACCEPTED_CONTAINER"] = cleanup.enter_context(accepted_web(status["project"]))
    club_only = "--club-only" in sys.argv
    if not club_only:
        os.environ["DESIGN_CATALOGUE_WEB"], os.environ["DESIGN_CATALOGUE_CONTAINER"] = cleanup.enter_context(
            accepted_web(status["project"], catalogue=True))
        run("compare.mjs", "learner", "--set", "learner")
        run("compare.mjs", "admin", "--set", "admin")
    # A payment under review blocks every other club checkout for the same buyer.
    cookies["checking"] = account("checking@example.test")[1]
    facts["accounts"]["checking"] = expect(200, "account", session=cookies["checking"])[1]["accountId"]
    facts["orders"] = node("orders", facts)
    fixture.write_text(json.dumps(facts))
    if club_only:
        run("compare.mjs", "club-only", "--set", "buyer", "--only", "^(pay-(form|ok|check)-club|club-subscription)$")
        pairs = json.loads((folder / "club-only" / "summary.json").read_text())
        # Club terms were a supplement over the old baseline; now every pair must be drawn by the pinned build.
        pinned = json.loads(Path("tests/design/accepted-layouts.json").read_text())["revision"]
        assert len(pairs) == 70 and all(row.get("reference") == pinned for row in pairs)
        limit = json.loads(Path("tests/design/differences.json").read_text())["noise"]
        assert all(not row.get("error") and row["percent"] <= limit for row in pairs)
        sys.exit(0)
    run("owned-course.mjs", "owned-course")
    run("motion.mjs", "motion")
    run("compare.mjs", "buyer", "--set", "buyer")
    facts["ids"]["edit"] = node("author", facts)
    fixture.write_text(json.dumps(facts))
    # The pinned guide editor reads personal entitlements. First check that
    # the new author library recognises the recording without any purchase.
    # Then give both builds the same entitled reader for the visual pair.
    def recording(author_view):
        query = "courses/knowledge" + ("?author=1" if author_view else "")
        cards = expect(200, query, session=cookies["author"])[1]["cards"]
        return next(card["live"] for card in cards if card["id"] == facts["ids"]["review"])

    assert recording(True) and not recording(False)
    run("recording.mjs", "author-recording")
    apply({"purchase": facts["offers"]["club6"], "role": "author"})
    assert recording(False) and recording(True)
    run("compare.mjs", "author", "--set", "edit")
    import hashlib
    demo = expect(200, "materials", dict(action="create", title="Разметка двух учебных записей"), cookies["author"])[1]["id"]
    for title in ("Первое наблюдение", "Второе наблюдение"):
        expect(200, "materials", dict(action="append", materialId=demo, body=dict(kind="video", text=title)), cookies["author"])
    sql(STATEMENTS["ready-video"], id=demo, project=project, seconds=5)
    facts["annotationLesson"] = demo
    fixture.write_text(json.dumps(facts))
    movie = Path("tests/fixtures/chapters.webm").read_bytes()
    fingerprint = hashlib.sha256(hashlib.sha256(movie).digest()).hexdigest()
    sql("UPDATE materials_video_uploads SET fingerprint=:'hash',bytes=:'size' WHERE material=:'id'",
        id=demo, hash=fingerprint, size=str(len(movie)))
    run("video-annotations.mjs", "video-annotations")
    run("purchase-acceptance.mjs", "purchase-acceptance")
    if not part:
        run("report.mjs", "report", "--evidence", str(folder), "--revision", revision)
