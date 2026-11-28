"""Recover open video privacy and Telegram admission work in the operator's queue."""
import hashlib
import json
from pathlib import Path
from uuid import uuid4


def assert_media_community(sample, backlog):
    jobs = {(row["kind"], row["id"], row["state"]) for row in backlog}
    assert ("video-privacy", sample["closing"], "closing") in jobs, backlog
    assert ("video-privacy", sample["opening"], "opening") in jobs, backlog
    assert ("video", sample["deleting"], "deleting") in jobs, backlog
    assert ("community-request", sample["approval"], "approval-unconfirmed") in jobs, backlog
    assert ("community-membership", sample["unsettled"], "approval-unconfirmed") in jobs, backlog
    assert ("community-request", sample["pending"], "pending") in jobs, backlog
    assert ("community-membership", sample["member"], "review") in jobs, backlog
    assert all(row["id"] != sample["replaced"] for row in backlog), backlog


def seed_media_community(author):
    from cabinet_fixture import expect, output, sql, status

    container = status["project"] + "-api-1"
    plain_project = "00000000-0000-4000-8000-000000000034"

    def edit(action, **fields):
        return expect(200, "materials", dict(action=action, **fields), author)[1]

    def provider(external, command, **fields):
        payload = dict(command=command, cookie=author, project=plain_project, external=external,
                       state="done", **fields)
        return json.loads(output("docker", "exec", "-i", "-w", "/app/dist/apps", container,
                                 "node", "--input-type=module", "-e",
                                 Path("tests/video-provider-fixture.mjs").read_text(),
                                 data=json.dumps(payload)))

    def ready_recording(title):
        material = edit("create", title=title)["id"]
        block = edit("append", materialId=material, body=dict(kind="video", text="Контур"))["draft"]["blocks"][0]["id"]
        external = str(uuid4())
        start = provider(external, dict(action="video_start", materialId=material, blockId=block,
                         bytes=12, filename="contour.mp4", fingerprint="3" * 64))
        assert start["code"] == 200
        recording = json.loads(start["body"])["attempt"]
        assert recording["state"] == "ready"
        return material, block, external, recording

    restricted = dict(privacy_type="nowhere", privacy_domains=[])
    public = dict(privacy_type="anywhere", privacy_domains=[])
    def publish(material, external, opened, **fields):
        edition = edit("read", materialId=material)["publication"]
        lesson = dict(materialId=material, version=edition["version"],
                      visibility=dict(open=opened, expectedGeneration=edition["generation"]))
        return provider(external, dict(action="publishLessons", lessons=[lesson]), **fields)

    videos = {}
    for state, title in (("closing", "Техника наброска"), ("opening", "Свет и тень")):
        material, _, external, recording = ready_recording(title)
        assert publish(material, external, True)["code"] == 200
        if state == "opening":
            closed = publish(material, external, False, title=recording["label"], privacy=public)
            assert closed["code"] == 200 and closed["privacyWrites"] == [restricted]
        opening = state == "opening"
        failed = publish(material, external, opening, title=recording["label"], mode="privacy_lost_response",
                         privacy=restricted if opening else public)
        assert failed["code"] == 503 and failed["privacyWrites"] == [public if opening else restricted]
        assert edit("read", materialId=material)["publication"]["privacyPending"]
        videos[state] = recording["id"]

    material, block, external, recording = ready_recording("Архив этюдов")
    edit("video_detach", materialId=material, blockId=block, previous=recording["id"], version=1)
    deletion = provider(external, dict(action="video_delete", materialId=material, recordingId=recording["id"]),
                        title=recording["label"], mode="delete_unavailable")
    assert deletion["code"] == 503 and json.loads(deletion["body"])["error"] == "deletion_unconfirmed"
    videos["deleting"] = recording["id"]

    # Each synthetic bot has its own update sequence; the stand's worker serves a different bot.
    # The historical invitation and account binding precede the real ingestion route.
    target = "00000000-0000-4000-8000-000000000040"
    chat, person = -1003802, 43701
    account = sql("""SELECT account_id FROM access_purchase_rights
                     WHERE kind='community' AND target_id=:'target' AND revoked_at IS NULL LIMIT 1""",
                  target=target)
    assert account
    receive = """const {handleCommunity}=await import('./dist/apps/server/modules/community/index.js');
        const response=await handleCommunity(new Request('http://localhost/internal/community/join',{
          method:'POST',headers:{authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,
          'content-type':'application/json'},body:process.argv[1]}));
        if(!response.ok) throw Error('admission failed '+response.status);
        console.log(await response.text());"""

    def event(bot, **fields):
        handled = output("docker", "exec", "-e", "TELEGRAM_BOT_ID=" + bot, container, "node",
                         "--input-type=module", "-e", receive, json.dumps(fields))
        assert json.loads(handled)["handled"]

    process_request = """const assert=(await import('node:assert/strict')).default;
        const {processCommunityRequest}=await import('./dist/apps/server/modules/community/index.js');
        const calls=[];
        globalThis.fetch=async(url,options)=>{
          assert.equal(url,'http://telegram:8081/community');
          const action=JSON.parse(options.body).action;
          calls.push(action);
          return Response.json({state:action==='observe'?'outside':process.argv[1]});
        };
        await processCommunityRequest();
        assert.deepEqual(calls,['observe','approve']);"""
    for bot in ("backup-pending", "backup-member", "backup-approval", "backup-unsettled"):
        url = "https://t.me/+" + uuid4().hex
        sql("""INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES(:'account',:'person',:'bot');
               INSERT INTO community_invitations(digest,bot,chat,person,account_id,target,expires)
               VALUES(:'digest',:'bot',:'chat',:'person',:'account',:'target',now()+interval '1 hour');""",
            bot=bot, person=person, chat=chat, account=account, target=target,
            digest=hashlib.sha256(url.encode()).hexdigest())
        join = {"chat": {"id": chat}, "from": {"id": person, "is_bot": False},
                "date": 1700000000, "invite_link": {"invite_link": url}}
        event(bot, updateId=43001, event=join)
        if bot == "backup-pending":
            event(bot, updateId=43002, event=join)
        elif bot == "backup-member":
            event(bot, updateId=43002, membership=dict(chat={"id": chat}, date=1700000001,
                  old_chat_member={"status": "left", "user": {"id": person}},
                  new_chat_member={"status": "member", "user": {"id": person}},
                  invite_link={"invite_link": url}))
        else:
            # Telegram can return an unavailable response or report the request already gone.
            outcome = "unavailable" if bot == "backup-approval" else "outside"
            output("docker", "exec", "-e", "TELEGRAM_BOT_ID=" + bot, container, "node",
                   "--input-type=module", "-e", process_request, outcome)
    return dict(**videos, pending="backup-pending:43002", replaced="backup-pending:43001",
                member="backup-member:43001", approval="backup-approval:43001", unsettled="backup-unsettled:43001")
