"""Public playback and private playback denial against an owned stand; only the Kinescope API answers are controlled."""
import base64
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4

import hashlib
import os
import re
import secrets
import sys
from datetime import datetime, timedelta, timezone


def prepare_profile(path):
    project="00000000-0000-4000-8000-000000000033"
    videos=[str(uuid4()),str(uuid4())]
    callback="https://callback.example.test/integrations/kinescope/v1/authorize"
    credentials="synthetic:playback"
    key=secrets.token_hex(32)
    configuration=json.dumps([project,callback,credentials,key],separators=(",",":"))
    now=datetime.now(timezone.utc)
    proof=dict(project=project,videos=videos,callback=callback,
               verifiedAt=now.isoformat().replace("+00:00","Z"),
               validUntil=(now+timedelta(hours=2)).isoformat().replace("+00:00","Z"),
               configuration=hashlib.sha256(configuration.encode()).hexdigest(),
               evidence=hashlib.sha256(b"controlled synthetic provider").hexdigest())
    fields=dict(KINESCOPE_PROJECT_ID=project,KINESCOPE_STRICT_PROJECT=project,
                KINESCOPE_CALLBACK_CREDENTIALS=credentials,KINESCOPE_PLAYBACK_SECRET=key,
                KINESCOPE_WEBHOOK_CREDENTIALS="synthetic:fixture",KINESCOPE_CALLBACK_URL=callback,
                KINESCOPE_DRM_ATTESTATION="'"+json.dumps(proof,separators=(",",":"))+"'")
    if "--standard" in sys.argv:
        del fields["KINESCOPE_DRM_ATTESTATION"]
        fields["KINESCOPE_DRM_MODE"]="standard"
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"w") as profile:
        for name,value in fields.items():
            profile.write(f"{name}={value}\n")
    print(",".join(videos))


if sys.argv[1:2]==["--prepare-profile"]:
    prepare_profile(sys.argv[2])
    sys.exit(0)

from identity_fixture import account, expect, output, revision, sql, status, web
from author_evidence import write_actions

project = "00000000-0000-4000-8000-000000000033"
email, author = account()
_, buyer = account()
_, other = account()
role = ["docker", "exec", "-i", status["project"]+"-api-1", "node", "dist/apps/server/author.js"]


def callback(external, token, code, credentials="synthetic:playback", kind="vod"):
    request = Request(web+"/integrations/kinescope/v1/authorize",
                      headers={"Content-Type": "application/json", "Authorization": "Basic "+base64.b64encode(credentials.encode()).decode()},
                      data=json.dumps({"id":external,"token":token,"type":kind}).encode())
    try:
        response = urlopen(request)
    except HTTPError as err:
        response = err
    with response:
        assert response.status == code, (response.status,code)


observations = {}


def observe(action, code, result):
    if not action.startswith("video_"):
        return
    name = "material_draft." + action
    if code == 200 and not result.get("warning"):
        if action in ("video_start", "video_replace", "video_status"):
            if not result.get("attempt") or result["attempt"]["state"] != "ready":
                return
        if action == "video_delete":
            assert result["deleted"]
        observations[name] = dict(command=name, status=code)
    if action == "video_preview":
        assert code == 409 and result == {"error": "viewer_session_unverified"}
        observations[name] = dict(command=name, status=code, error=result["error"])


def provider(command, external, code=200, **fields):
    payload = dict(command=command, cookie=author, external=external, project=project, state="done", encrypted=True)
    payload.update(fields)
    raw=output("docker","exec","-i","-w","/app/dist/apps",status["project"]+"-api-1","node","--input-type=module","-e",
               Path("tests/video-provider-fixture.mjs").read_text(),data=json.dumps(payload))
    result=json.loads(raw)
    assert result["code"]==code,(result["code"],code)
    body = json.loads(result["body"] or "{}")
    if command:
        observe(command["action"], result["code"], body)
    return body


def verify():
    def material(action, code=200, **fields):
        body = expect(code,"materials",dict(action=action,**fields),author)[1]
        observe(action, code, body)
        return body
    def course(action, code=200, **fields):
        return expect(code,"courses",dict(action=action,**fields),author)[1]
    mid=material("create",title="Синтетическая орбита")["id"]
    def add(body):
        return material("append",materialId=mid,body=body)["draft"]["blocks"][-1]["id"]
    first=add(dict(kind="text",style="heading",text="Начало"))
    block=add(dict(kind="video",text="Вращение"))
    last=add(dict(kind="text",style="paragraph",text="Конец"))
    asset=material("upload",materialId=mid,mime="application/octet-stream",data="YWJj")["assetId"]
    file=add(dict(kind="file",text="Тетрадь",assetId=asset))
    ids=dict(materialId=mid,blockId=block)
    def publish(open_,code=200):
        edition=material("read",materialId=mid)["publication"]
        return course("publishLessons",code,lessons=[dict(materialId=mid,version=edition["version"],visibility=dict(open=open_,expectedGeneration=edition["generation"]))])
    def token(result):
        assert not urlsplit(result["embed"]).query
        permit=result["drm"]["auth"]["token"]
        assert re.fullmatch(r"[0-9]{10}\.[a-zA-Z0-9_-]{22}\.[a-zA-Z0-9_-]{43}",permit)
        return permit
    def deletion(recording):
        return dict(action="video_delete",materialId=mid,recordingId=recording)
    broken=str(uuid4())
    # The isolated stand attests only these synthetic provider IDs.
    original, replacement = os.environ["PLAYBACK_TEST_IDS"].split(",")
    start=dict(action="video_start",**ids,bytes=15,filename="synthetic.mp4",fingerprint="a"*64)
    preflight=provider(start,original,mode="project_failure")
    assert preflight["warning"]=="retry_start"
    row=provider(start,original)["attempt"]
    assert preflight["attempt"]["id"]==row["id"]
    preview=dict(action="video_preview",**ids)
    for cookie,code in [(None,401),(other,403)]:
        expect(code,"materials",preview,cookie)
    tickets = "--tickets" in sys.argv
    if tickets:
        from urllib.parse import parse_qs
        def preview_permit():
            result=expect(200,"materials",preview,author)[1]
            return parse_qs(urlsplit(result["embed"]).query)["drmauthtoken"][0]
        connection=secrets.token_urlsafe(32)
        expect(200,"delegation/connect",{"fingerprint":hashlib.sha256(connection.encode()).hexdigest()},author)
        try:
            # The browser proxy forwards only session cookies. Exercise the
            # delegated API directly on the isolated stand, without a session.
            script = """
                import assert from "node:assert/strict";
                import {readFileSync} from "node:fs";
                const {connection, preview} = JSON.parse(readFileSync(0, "utf8"));
                const response = await fetch("http://127.0.0.1:8080/api/v1/materials", {
                    method:"POST",
                    headers:{"content-type":"application/json", authorization:"Bearer "+connection},
                    body:JSON.stringify(preview)
                });
                assert.equal(response.status, 409);
                assert.deepEqual(await response.json(), {error:"viewer_session_unverified"});
            """
            output("docker", "exec", "-i", status["project"]+"-api-1",
                   "node", "--input-type=module", "-e", script,
                   data=json.dumps(dict(connection=connection, preview=preview)))
        finally:
            expect(200,"delegation/revoke",{},author)
        permit=preview_permit()
        callback(original,permit,200)
        callback(replacement,permit,403)
        callback(original,permit,200)
        callback(original,permit,403)
    else:
        material(code=409, **preview)
    assert row["embed"] is None
    course_id=course("create",title="Орбиты")["id"]
    course("save",courseId=course_id,version=1,entries=[dict(id=str(uuid4()),materialId=mid)])
    course("publishProgramme",courseId=course_id,version=2)
    path=f"lessons/{mid}/playback/{block}"
    scoped=f"courses/{course_id}/{path}"
    if tickets:
        publish(False)
        uid=expect(200,"account",session=buyer)[1]["accountId"]
        sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'uid',:'cid')",uid=uid,cid=course_id)
        expect(401,path)
        expect(403,path,session=other)
        # A club member has no individual course purchase. The same player
        # can ask for more licences after startup, a pause or a quality change.
        member=expect(200,"account",session=other)[1]["accountId"]
        club=str(uuid4())
        sql("INSERT INTO access_club_selection(kind,target_id) VALUES('course',:'c')",c=course_id)
        sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES(:'p',:'a','club',:'c')",p=club,a=member,c=str(uuid4()))
        assert expect(200,f"courses/{course_id}/lessons/{mid}",session=other)[1]["deferPlayback"]
        for route in (scoped,path):
            token_member=expect(200,route,session=other)[1]["drm"]["auth"]["token"]
            for _ in range(4):
                callback(original,token_member,200)
        # Simulate elapsed viewing time without waiting on the wall clock.
        def advance(account,minutes):
            sql("UPDATE materials_video_tickets SET expires_at=expires_at-make_interval(mins=>:'n'::int) WHERE account=:'a'",a=account,n=str(minutes))
        advance(member,15)
        callback(original,token_member,200)
        advance(member,24*60-15-1)
        callback(original,token_member,200)
        advance(member,1)
        callback(original,token_member,403)
        active=expect(200,scoped,session=other)[1]["drm"]["auth"]["token"]
        callback(original,active,200)
        sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=:'p'",p=club)
        callback(original,active,403)
        expect(403,scoped,session=other)
        sql("UPDATE access_purchase_rights SET revoked_at=NULL,expires_at=now()+interval '1 month' WHERE purchase_id=:'p'",p=club)
        monthly=expect(200,scoped,session=other)[1]["drm"]["auth"]["token"]
        for _ in range(3):
            callback(original,monthly,200)
        expect(200,"auth/sign-out",{},other)
        callback(original,monthly,403)
        assert expect(200,f"lessons/{mid}",session=buyer)[1]["deferPlayback"]
        def issue():
            return expect(200,scoped,session=buyer)[1]["drm"]["auth"]["token"]
        permit=issue()
        callback(original,permit,200)
        callback(original,permit,200)
        advance(uid,15)
        callback(original,permit,200)
        permit=issue()
        callback(replacement,permit,403)
        callback(original,permit+"x",403)
        callback(original,permit,200)
        progress=f"courses/{course_id}/lessons/{mid}/progress"
        visit=expect(200,progress,{"visit":True},buyer)[1]["visitId"]
        expect(200,progress,dict(visitId=visit,block=block,recording=row["id"],seconds=7.25),buyer)
        resumed=expect(200,scoped,session=buyer)[1]
        assert resumed["recording"]==row["id"] and resumed["seconds"]==7.25
        stale=issue()
        publish(False)
        callback(original,stale,403)
        permit=issue()
        callback(original,permit,200)
        replace=dict(start,action="video_replace",previous=row["id"],fingerprint="b"*64)
        provider(replace,replacement)
        retained=expect(200,scoped,session=buyer)[1]
        assert retained["recording"]==row["id"] and retained["seconds"]==7.25
        callback(original,retained["drm"]["auth"]["token"],200)
        sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'uid'",uid=uid)
        callback(original,permit,403)
        expect(403,scoped,session=buyer)
        ticket=preview_permit()
        callback(replacement,ticket,200)
        expect(200,"auth/sign-out",{},author)
        callback(replacement,ticket,403)
        evidence=Path(".evidence")/("stand-"+revision)
        evidence.mkdir(parents=True,exist_ok=True)
        (evidence/"tickets.json").write_text(json.dumps(dict(revision=revision,provider="controlled",checks=["preview","closed","preview limit","club renewals","15 minutes","23h59","24h expiry","club revocation","resume","draft replacement","edition","revocation","sign-out"])))
        print("PASS: private draft, edition, grant revocation and licence")
        return
    assert publish(False,409)=={"error":"viewer_session_unverified"}
    expect(404,f"lessons/{mid}")
    publish(True)
    assert "annotations" not in expect(200,path)[1]
    annotations = dict(action="video_annotations", **ids)
    for session, code in [(None,401),(other,403)]:
        expect(code,"materials",annotations,session)
    original_notes = material(**annotations)
    track = dict(language="ru", vtt="WEBVTT\n\n00:00.000 --> 00:01.000\nОрбита")
    notes = dict(chapters=[dict(title="Орбита",position=0)],tracks=[track])
    save_notes = dict(action="video_annotations_save",**ids,recordingId=original_notes["recordingId"],version=original_notes["version"],**notes)
    material(**save_notes)
    expect(409,"materials",save_notes,author)
    assert "annotations" not in expect(200,path)[1]
    publish(True)
    assert expect(200,path)[1]["annotations"] == notes
    expect(200,"materials",{**save_notes,"version":original_notes["version"]+1,"tracks":[]},author)
    assert expect(200,path)[1]["annotations"] == notes
    guest=token(expect(200,path)[1])
    callback(original,guest,200)
    uid=expect(200,"account",session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'uid',:'cid')",uid=uid,cid=course_id)
    def play():
        return token(expect(200,scoped,session=buyer)[1])
    initial=play()
    assert initial != guest
    callback(original,initial,200)
    callback(original,initial,403,kind="live")
    callback(original,initial,401,"synthetic:other")
    callback(replacement,initial,403)
    callback(original,"",403)
    callback(original,initial[:-1]+("B" if initial.endswith("A") else "A"),403)
    material("edit",materialId=mid,blockId=first,version=1,body=dict(kind="text",style="heading",text="Черновое начало"))
    publish(False)
    callback(original,guest,403)
    for lesson in (f"lessons/{mid}", f"courses/{course_id}/lessons/{mid}"):
        for route in (lesson,lesson+"/assets/"+asset):
            expect(401,route)
            expect(403,route,session=other)
        assert expect(200,lesson,session=buyer)[1]["material"]["blocks"][0]["body"]["text"]=="Начало"
        with urlopen(Request(web+"/api/v1/"+lesson+"/assets/"+asset,headers={"Cookie":buyer})) as attachment:
            assert attachment.read()==b"abc"
    for route in (path,scoped):
        expect(401,route)
        expect(403,route,session=other)
        assert expect(409,route,session=buyer)[1] == {"error":"viewer_session_unverified"}
    callback(original,initial,403)
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'uid'",uid=uid)
    expect(403,path,session=buyer)
    callback(original,initial,403)
    publish(True)
    callback(original,initial,403)
    provider(deletion(row["id"]),original,409)
    replace=dict(start,action="video_replace",previous=row["id"],fingerprint="b"*64)
    failed=provider(replace,broken,state="error")["attempt"]
    publish(True,409)
    callback(original,play(),200)
    provider(deletion(row["id"]),original,409)
    new=provider(dict(replace,previous=failed["id"]),replacement,state="processing")["attempt"]
    publish(True,409)
    callback(original,play(),200)
    provider(dict(action="video_status",**ids),replacement)
    candidate=provider(dict(replace,previous=failed["id"],fingerprint="c"*64),str(uuid4()))["attempt"]
    info=material("read",materialId=mid)
    assert candidate["id"] in [r["id"] for r in info["variants"]]
    publish(True,409)
    provider(deletion(candidate["id"]),original,409)
    material("video_resolve",**ids,version=info["publication"]["version"],recordingId=new["id"])
    callback(original,play(),200)
    info=material("read",materialId=mid)["publication"]
    release=dict(action="publishLessons",lessons=[dict(materialId=mid,version=info["version"])])
    for mode in ("missing_signing","wrong_strict","no_attestation","expired_attestation"):
        provider(release,replacement,409,mode=mode)
        callback(original,play(),200)
    publish(True)
    callback(original,initial,403)
    callback(replacement,play(),200)
    assert "annotations" not in expect(200,path)[1]
    blocks=expect(200,"lessons/"+mid,session=buyer)[1]["material"]["blocks"]
    assert [b["id"] for b in blocks]==[first,block,last,file]
    provider(deletion(row["id"]),original,503,mode="missing")
    provider(deletion(row["id"]),original,503,title=row["label"],state="processing")
    assert sql("SELECT delete_requested FROM materials_video_uploads WHERE id=:'id'",id=row["id"])=="f"
    provider(deletion(row["id"]),original,503,title="foreign")
    provider(deletion(row["id"]),original,title=row["label"])
    provider(None,original,webhook=True)
    assert sql("SELECT deleted FROM materials_video_uploads WHERE id=:'id'",id=row["id"])=="t"
    def video_block():
        return next(b for b in material("read",materialId=mid)["draft"]["blocks"] if b["id"]==block)
    viewed=video_block()
    caption=dict(kind="video",text="Новая подпись")
    material("edit",**ids,version=viewed["version"],body=caption)
    material("video_detach",409,**ids,previous=new["id"],version=viewed["version"])
    material("edit",409,**ids,version=viewed["version"],body=viewed["body"])
    conflict=video_block()
    material("video_detach",409,**ids,previous=new["id"],version=conflict["version"])
    assert video_block()==conflict and conflict["alternatives"]==[viewed["body"]]
    material("edit",**ids,version=conflict["version"],body=caption)
    material("video_detach",**ids,previous=new["id"],version=video_block()["version"])
    provider(deletion(new["id"]),replacement,409)
    publish(False)
    provider(deletion(new["id"]),replacement,409)
    publish(False)
    provider(deletion(new["id"]),replacement,title=new["label"])
    expect(403,path,session=buyer)
    material("video_delete",409,materialId=mid,recordingId=str(uuid4()))
    block2=add(dict(kind="video",text="Загрузка на момент открепления"))
    ext2=str(uuid4())
    pending=provider(dict(start,blockId=block2),ext2,mode="detach_during_init")["attempt"]
    assert sql("SELECT external FROM materials_video_uploads WHERE id=:'id'",id=pending["id"])==ext2
    provider(deletion(pending["id"]),ext2,title=pending["label"])
    # Choosing text resolves the conflict and releases the draft's recording without removing the text.
    changed=add(dict(kind="video",text="Подпись"))
    changed_ids=dict(materialId=mid,blockId=changed)
    ext3=str(uuid4())
    uploaded=provider(dict(start,blockId=changed),ext3)["attempt"]
    material("edit",**changed_ids,version=1,body=dict(kind="video",text="Правка"))
    text_body=dict(kind="text",style="paragraph",text="Теперь текст")
    conflict=material("edit",409,**changed_ids,version=1,body=text_body)["draft"]["blocks"][-1]
    assert conflict["alternatives"]==[text_body]
    material("edit",**changed_ids,version=conflict["version"],body=text_body)
    read=material("read",materialId=mid)
    assert read["draft"]["blocks"][-1]["body"]==text_body
    assert uploaded["id"] in [r["id"] for r in read["detached"]]
    provider(deletion(uploaded["id"]),ext3,title=uploaded["label"])
    proof_result()
    write_actions(revision, "playback", list(observations.values()))
    print("PASS: published order, private preview denied, public guest, public licence revoked on closure, expired grant, replacement, foreign and referenced delete, late event")

def proof_result():
    from datetime import date
    ref=f"stand-{revision}/playback-controlled.json"
    entry=dict(revision=revision,date=date.today().isoformat(),result="passed",provider="controlled",actual="PostgreSQL и штатные маршруты подтвердили открытый просмотр гостем и покупателем, отказ в закрытой публикации и предпросмотре. Закрытие опубликованного урока отозвало гостевой доступ к тексту и вложению и прежнюю лицензию. Покупатель с правом получил опубликованный текст и вложение, после истечения права урок оказался закрыт. Обработчик лицензии отклонил изменённое разрешение и предыдущую редакцию. Конкурирующие варианты сохранены, до готовой публикации воспроизводилась старая редакция. Открепление во время init, отказ удаления используемой записи и поздний webhook проверены.",reference=ref)
    target=Path(".evidence",ref);target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(json.dumps(entry,ensure_ascii=False,indent=2))
    registry=Path(".evidence/feature-checks/33.json");registry.parent.mkdir(parents=True,exist_ok=True)
    record=json.loads(registry.read_text()) if registry.exists() else {"evidence":[],"ownerAcceptance":[]}
    record["evidence"]=[e for e in record["evidence"] if (e["revision"],e["provider"])!=(revision,"controlled")]+[entry]
    registry.write_text(json.dumps(record,ensure_ascii=False,indent=2))
    registry.chmod(0o644)

output(*role,"grant",data=email)
try:
    verify()
finally:
    output(*role,"revoke",data=email)
