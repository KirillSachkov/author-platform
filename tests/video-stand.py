"""Controlled provider, fresh API processes, real stand sessions and PostgreSQL."""
import json
from datetime import date
from pathlib import Path
from uuid import uuid4
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from identity_fixture import account, expect, output, revision, sql, status, web


def evidence(provider, actual):
    reference = f"stand-{revision}/video-{provider}.json"
    entry = dict(revision=revision, date=date.today().isoformat(), result="passed",
                 provider=provider, actual=actual, reference=reference)
    report = Path(".evidence") / reference
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(entry, ensure_ascii=False, indent=2))
    registry = Path(".evidence/feature-checks/32.json")
    registry.parent.mkdir(parents=True, exist_ok=True)
    record = json.loads(registry.read_text()) if registry.exists() else {"evidence": [], "ownerAcceptance": []}
    record["evidence"].append(entry)
    tmp = registry.with_suffix(".tmp")
    tmp.write_text(json.dumps(record, ensure_ascii=False, indent=2))
    tmp.chmod(0o644)
    tmp.replace(registry)


def verify(author, buyer):
    project, external = str(uuid4()), str(uuid4())
    mid = expect(200, "materials", {"action":"create","title":"Синтетические видеозаписи"}, author)[1]["id"]
    def block():
        body = {"kind":"video","text":"Тестовая запись"}
        return expect(200, "materials", {"action":"append","materialId":mid,"body":body}, author)[1]["draft"]["blocks"][-1]["id"]
    first, second, third = block(), block(), block()
    start = dict(action="video_start",materialId=mid,blockId=first,filename="synthetic.mp4",bytes=12,fingerprint="a"*64)
    check = dict(action="video_status",materialId=mid,blockId=first)
    for session, code in [(None,401),(buyer,403)]:
        for command in (start,check):
            expect(code,"materials",command,session)
    try:
        urlopen(Request(web+"/integrations/kinescope/v1/webhook",data=b"{}"),timeout=5)
        raise AssertionError("anonymous webhook accepted")
    except HTTPError as denied:
        assert denied.code == 401
    def step(command=None, code=200, **overrides):
        payload = dict(command=command,cookie=author,external=external,project=project,state="processing")
        payload.update(overrides)
        raw = output("docker","exec","-i","-w","/app/dist/apps",status["project"]+"-api-1","node","--input-type=module","-e",
                     Path("tests/video-provider-fixture.mjs").read_text(),data=json.dumps(payload))
        result = json.loads(raw)
        assert result["code"] == code
        return json.loads(result["body"] or "{}"),result["starts"],result["reads"]
    initial, n, reads = step(start,mode="early",state="uploading")
    original = initial["attempt"]
    assert n == reads == 1 and original["id"] != external and original["endpoint"] and original["state"] == "uploading"
    paused=step(check,state="suspended")[0]["attempt"]
    assert paused["state"]=="uploading" and paused["endpoint"]==original["endpoint"], "suspended upload must remain resumable"
    mismatch=step(check,state="done",mode="mismatch")[0]
    assert mismatch["attempt"]["endpoint"] is None and mismatch["warning"]=="recording_mismatch", "mismatched identity must withhold the transfer address"
    again,n,_ = step(start)
    assert n == 0 and again["attempt"]["id"] == original["id"] and again["attempt"]["state"] == "processing"
    unknown=step(check,state="new-provider-state")[0]
    assert unknown["attempt"]["state"]=="processing" and unknown["warning"]=="lookup_unavailable"
    assert sql("SELECT state FROM materials_video_uploads WHERE id=:'id';", id=original["id"])=="processing"
    step({**start,"fingerprint":"b"*64},code=409)
    assert step(webhook=False,code=401)[2] == 0
    assert step(check,webhook=True,state="done",mode="race")[2] >= 2
    assert sql("SELECT state FROM materials_video_uploads WHERE id=:'id';", id=original["id"]) == "ready", "latest webhook result lost"
    assert step(webhook=True,state="done")[2] == 0
    ready = step(check)[0]["attempt"]
    assert ready["state"] == "ready" and ready["externalId"] == external and ready["embed"] != external
    assert step({**check,"blockId":second})[0]["attempt"] is None
    external = str(uuid4())
    lost,n,_ = step({**start,"blockId":second},mode="unknown")
    assert n == 1 and lost["attempt"]["state"] == "unknown"
    replay,n,_ = step({**start,"blockId":second},mode="ambiguous")
    assert n == 0 and replay["attempt"] == lost["attempt"]
    latest = step({**check,"blockId":second},state="done",title="ap-upload-"+lost["attempt"]["id"])[0]["attempt"]
    assert latest["id"] == lost["attempt"]["id"] and latest["state"] == "ready"
    fourth=block()
    external=str(uuid4())
    expired=step({**start,"blockId":fourth},state="uploading",mode="expired")[0]["attempt"]
    assert expired["endpoint"] is None and expired["transferIssue"]=="expired", "expired address still offered"
    retry,n,_=step({**start,"blockId":fourth},state="suspended")
    assert n==0 and retry["attempt"]["transferIssue"]=="expired"
    rejected,n,_ = step({**start,"blockId":third},mode="rejected")
    assert n == 1 and rejected["attempt"]["state"] == "rejected"
    assert step({**start,"blockId":third})[1] == 0
    external=str(uuid4())
    failed,n,_=step({**start,"blockId":block()},state="error")
    assert n==1 and failed["attempt"]["state"]=="failed" and failed["attempt"]["endpoint"] is None
    assert sql("SELECT count(*) FROM materials_video_uploads WHERE material=:'mid' AND state='ready';", mid=mid) == "2"
    evidence("controlled","Две независимые попытки сохранили ID после перезапуска процесса. Раннее и повторное событие, отсутствие события, неоднозначный init и явный отказ проверены. Прямые запросы гостя и покупателя получили 401 и 403.")

if __name__ == "__main__":
    assert sql("SELECT count(*) FROM identity.author;") == "0"
    email, author = account()
    _, buyer = account()
    role = ("docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js")
    output(*role,"grant",data=email)
    try:
        verify(author,buyer)
    finally:
        output(*role,"revoke",data=email)
