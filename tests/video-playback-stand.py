"""Protected playback against an owned stand; only the Kinescope API answers are controlled."""
import base64
import json
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4

from identity_fixture import account, expect, output, sql, status, web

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


def provider(command, external, code=200, **fields):
    payload = dict(command=command, cookie=author, external=external, project=project, state="done", encrypted=True)
    payload.update(fields)
    raw=output("docker","exec","-i","-w","/app/dist/apps",status["project"]+"-api-1","node","--input-type=module","-e",
               Path("tests/video-provider-fixture.mjs").read_text(),data=json.dumps(payload))
    result=json.loads(raw)
    assert result["code"]==code,(result["code"],code)
    return json.loads(result["body"] or "{}")


def verify():
    def material(action, code=200, **fields):
        return expect(code,"materials",dict(action=action,**fields),author)[1]
    def course(action, code=200, **fields):
        return expect(code,"courses",dict(action=action,**fields),author)[1]
    mid=material("create",title="Синтетическая орбита")["id"]
    def add(body):
        return material("append",materialId=mid,body=body)["draft"]["blocks"][-1]["id"]
    first=add(dict(kind="text",style="heading",text="Начало"))
    block=add(dict(kind="video",text="Вращение"))
    last=add(dict(kind="text",style="paragraph",text="Конец"))
    ids=dict(materialId=mid,blockId=block)
    def publish(open_,code=200):
        edition=material("read",materialId=mid)["publication"]
        course("publishLessons",code,lessons=[dict(materialId=mid,version=edition["version"],visibility=dict(open=open_,expectedGeneration=edition["generation"]))])
    def token(result):
        return parse_qs(urlsplit(result["embed"]).query)["drmauthtoken"][0]
    def deletion(recording):
        return dict(action="video_delete",materialId=mid,recordingId=recording)
    original, replacement, broken = [str(uuid4()) for _ in range(3)]
    start=dict(action="video_start",**ids,bytes=15,filename="synthetic.mp4",fingerprint="a"*64)
    row=provider(start,original)["attempt"]
    preview=dict(action="video_preview",**ids)
    for cookie,code in [(None,401),(other,403)]:
        expect(code,"materials",preview,cookie)
    preview_token=token(expect(200,"materials",preview,author)[1])
    callback(original,preview_token,200)
    course_id=course("create",title="Орбиты")["id"]
    course("save",courseId=course_id,version=1,entries=[dict(id=str(uuid4()),materialId=mid)])
    course("publishProgramme",courseId=course_id,version=2)
    path=f"lessons/{mid}/playback/{block}"
    scoped=f"courses/{course_id}/{path}"
    publish(True)
    guest=token(expect(200,path)[1])
    callback(original,guest,200)
    publish(False)
    callback(original,guest,403)
    for route in (path,scoped):
        expect(401,route)
        expect(403,route,session=other)
    uid=expect(200,"account",session=buyer)[1]["accountId"]
    sql("INSERT INTO access_course_grants(account_id,course_id) VALUES(:'uid',:'cid')",uid=uid,cid=course_id)
    def play():
        return token(expect(200,scoped,session=buyer)[1])
    initial=play()
    callback(original,initial,200)
    callback(original,initial,403,kind="live")
    callback(original,initial,401,"synthetic:other")
    callback(replacement,initial,403)
    callback(original,"",403)
    sql("UPDATE access_course_grants SET expires_at=now() WHERE account_id=:'uid'",uid=uid)
    callback(original,initial,403)
    expect(403,path,session=buyer)
    sql("UPDATE access_course_grants SET expires_at=NULL WHERE account_id=:'uid'",uid=uid)
    provider(deletion(row["id"]),original,409)
    replace=dict(start,action="video_replace",previous=row["id"],fingerprint="b"*64)
    failed=provider(replace,broken,state="error")["attempt"]
    callback(original,preview_token,403)
    publish(False,409)
    callback(original,play(),200)
    provider(deletion(row["id"]),original,409)
    new=provider(dict(replace,previous=failed["id"]),replacement,state="processing")["attempt"]
    publish(False,409)
    callback(original,play(),200)
    provider(dict(action="video_status",**ids),replacement)
    candidate=provider(dict(replace,previous=failed["id"],fingerprint="c"*64),str(uuid4()))["attempt"]
    info=material("read",materialId=mid)
    assert candidate["id"] in [r["id"] for r in info["variants"]]
    publish(False,409)
    provider(deletion(candidate["id"]),original,409)
    material("video_resolve",**ids,version=info["publication"]["version"],recordingId=new["id"])
    callback(original,play(),200)
    publish(False)
    callback(original,initial,403)
    callback(replacement,play(),200)
    blocks=expect(200,"lessons/"+mid,session=buyer)[1]["material"]["blocks"]
    assert [b["id"] for b in blocks]==[first,block,last]
    provider(deletion(row["id"]),original,503,title="foreign")
    provider(deletion(row["id"]),original,title=row["label"])
    provider(None,original,webhook=True)
    assert sql("SELECT deleted FROM materials_video_uploads WHERE id=:'id'",id=row["id"])=="t"
    material("video_detach",**ids,previous=new["id"])
    provider(deletion(new["id"]),replacement,409)
    publish(False)
    provider(deletion(new["id"]),replacement,title=new["label"])
    expect(409,path,session=buyer)
    material("video_delete",409,materialId=mid,recordingId=str(uuid4()))
    print("PASS: published order, preview, guest, grant expiry, unauthorized session, replacement, foreign and referenced delete, late event")

output(*role,"grant",data=email)
try:
    verify()
finally:
    output(*role,"revoke",data=email)
