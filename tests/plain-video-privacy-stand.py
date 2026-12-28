"""Revocation and restoration of a stable non-DRM embed on the normal publication routes."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from uuid import uuid4
from identity_fixture import account, expect, output, revision, sql, status
from author_evidence import write_actions

project = "00000000-0000-4000-8000-000000000034"
email, author = account()
role = ["docker","exec","-i",status["project"]+"-api-1","node","dist/apps/server/author.js"]
external = str(uuid4())
custom = {"privacy_type":"custom","privacy_domains":["school.example.test"]}
hidden = {"privacy_type":"nowhere","privacy_domains":[]}

def provider(command, **fields):
    payload = dict(command=command, cookie=author, project=project, external=external, state="done", **fields)
    return json.loads(output("docker","exec","-i","-w","/app/dist/apps",status["project"]+"-api-1",
        "node","--input-type=module","-e",Path("tests/video-provider-fixture.mjs").read_text(), data=json.dumps(payload)))

def verify():
    def edit(action, **fields):
        return expect(200,"materials",dict(action=action,**fields),author)[1]
    mid=edit("create",title="Общий открытый материал")["id"]
    block=edit("append",materialId=mid,body=dict(kind="video",text="Геометрия"))["draft"]["blocks"][0]["id"]
    start=dict(action="video_start",materialId=mid,blockId=block,bytes=12,filename="plain.mp4",fingerprint="3"*64)
    recording=json.loads(provider(start)["body"])["attempt"]
    def visibility(opened,edition=None):
        pub=edition or edit("read",materialId=mid)["publication"]
        return dict(action="publishLessons",lessons=[dict(materialId=mid,version=pub["version"],
                   visibility=dict(open=opened,expectedGeneration=pub["generation"]))])
    def sync(privacy,command=None,**options):
        fields=dict(title=recording["label"],privacy=privacy)
        fields.update(options)
        return provider(command or dict(action="syncVideoPrivacy",materialId=mid),**fields)
    paths=["lessons/"+mid+"/playback/"+block]
    for title in ["Курс один","Курс два"]:
        cid=expect(200,"courses",dict(action="create",title=title),author)[1]["id"]
        expect(200,"courses",dict(action="save",courseId=cid,version=1,entries=[dict(id=str(uuid4()),materialId=mid)]),author)
        expect(200,"courses",dict(action="publishProgramme",courseId=cid,version=2),author)
        paths.append("courses/"+cid+"/"+paths[0])
    expect(200,"courses",visibility(True),author)
    for path in paths:
        playback=expect(200,path)[1]
        assert playback["recording"]==recording["id"] and "drm" not in playback
    # Simulate an imported publication whose separate local record carries the same provider ID.
    # Current uploads enforce UNIQUE(project,external); a historical project reference can still differ.
    alias=edit("create",title="Историческая публикация")["id"]
    alias_block=edit("append",materialId=alias,body=dict(kind="text",text="Архив",style="paragraph"))["draft"]["blocks"][0]["id"]
    def alias_release(opened):
        edition=edit("read",materialId=alias)["publication"]
        return dict(action="publishLessons",lessons=[dict(materialId=alias,version=edition["version"],
                    visibility=dict(open=opened,expectedGeneration=edition["generation"]))])
    expect(200,"courses",alias_release(True),author)
    sql("""WITH historic AS (INSERT INTO materials_video_uploads(material,block,project,filename,bytes,fingerprint,state,external,attached)
        SELECT :'mid',:'block',:'oldProject',filename,bytes,fingerprint,state,external,false FROM materials_video_uploads WHERE id=:'original'
        RETURNING id) INSERT INTO materials_published_videos(material,block,recording) SELECT :'mid',:'block',id FROM historic""",
        mid=alias,block=alias_block,oldProject=str(uuid4()),original=recording["id"])
    def retire_alias(**options):
        """Publish the imported material without the video it still carries."""
        expect(200,"courses",alias_release(True),author)
        sql("""INSERT INTO materials_published_videos(material,block,recording)
            SELECT :'mid',:'block',id FROM materials_video_uploads WHERE material=:'mid'""",mid=alias,block=alias_block)
        return sync(hidden,alias_release(True),**options)
    def state(material):
        return sql("SELECT embed_privacy_state,deleted FROM materials_video_uploads WHERE material=:'m'",m=material)
    shared=sync(custom,visibility(False))
    assert shared["code"]==200 and not shared["privacyWrites"]
    last=sync(custom,alias_release(False))
    assert last["code"]==200 and last["privacyWrites"]==[hidden]
    restored=sync(hidden,visibility(True))
    assert restored["code"]==200 and restored["privacyWrites"]==[custom]
    expect(200,"courses",alias_release(False),author)
    denied=sync(custom,visibility(False),title="Другая запись")
    assert denied["code"]==503 and not denied["privacyWrites"]
    for path in paths:
        expect(401,path)
    assert edit("read",materialId=mid)["publication"]["privacyPending"]
    lost=sync(custom,mode="privacy_lost_response")
    assert lost["code"]==503 and lost["privacyWrites"]==[hidden]
    retry = dict(action="syncVideoPrivacy", materialId=mid)
    retried=sync(lost["privacy"], retry)
    assert retried["code"]==200 and not retried["privacyWrites"]
    assert not edit("read",materialId=mid)["publication"]["privacyPending"]
    restored=sync(hidden,visibility(True))
    assert restored["code"]==200 and restored["privacyWrites"]==[custom]
    for path in paths:
        assert expect(200,path)[1]["recording"]==recording["id"]
    edition=edit("read",materialId=mid)["publication"]
    with ThreadPoolExecutor() as pool:
        results=list(pool.map(lambda opened: sync(custom,visibility(opened,edition)),(True,False)))
    assert sorted(r["code"] for r in results)==[200,409]
    closed=not edit("read",materialId=mid)["publication"]["open"]
    assert results[1]["privacyWrites"]==([hidden] if closed else [])
    for path in paths:
        expect(401 if closed else 200,path)
    if closed:
        assert sync(hidden,visibility(True))["code"]==200
    text=dict(kind="text",style="paragraph",text="Сохрани этот текст")
    edit("edit",materialId=mid,blockId=block,version=1,body=text)
    info=edit("read",materialId=mid)
    assert recording["id"] in [row["id"] for row in info["detached"]]
    delete=dict(action="video_delete",materialId=mid,recordingId=recording["id"])
    assert provider(delete,title=recording["label"])["code"]==409
    # Every answer takes four seconds: the author is not kept waiting for the whole exchange, and a repeat finishes it.
    slow=sync(custom,visibility(True),latency=4000)
    assert slow["code"]==503 and slow["privacyWrites"]==[hidden] and state(mid)=="closing|f"
    released=sync(hidden)
    assert released["code"]==200 and not released["privacyWrites"] and state(mid)=="closed|f"
    assert expect(200,"lessons/"+mid)[1]["material"]["blocks"][0]["body"]==text
    # The imported placement still has to be closed, so its provider video stays.
    pending=retire_alias(title="Другая запись")
    assert pending["code"]==503 and state(alias)=="closing|f"
    assert provider(delete,title=recording["label"])["code"]==409
    close_alias=dict(action="syncVideoPrivacy",materialId=alias)
    with ThreadPoolExecutor() as pool:
        closing=pool.submit(sync,hidden,close_alias)
        deleting=pool.submit(provider,delete,title=recording["label"],mode="delete_unavailable")
        assert closing.result()["code"]==200 and deleting.result()["code"] in (409,503)
    # The provider deleted the video, and its answer was lost. The next check finds the video gone.
    assert provider(delete,title=recording["label"],mode="delete_unavailable")["code"]==503
    assert state(mid)=="closed|f"
    assert retire_alias(mode="missing")["code"]==200
    assert state(mid)=="closed|t" and state(alias)=="original|f"
    # A deleted video asks the provider nothing.
    gone=retire_alias()
    assert gone["code"]==200 and gone["reads"]==0 and state(alias)=="original|f"
    assert provider(delete,title=recording["label"])["code"]==200
    proof=Path(".evidence","stand-"+revision,"plain-embed-privacy.json")
    proof.parent.mkdir(parents=True,exist_ok=True)
    proof.write_text(json.dumps(dict(revision=revision,provider="controlled",courses=2,sharedExternalPreserved=shared["privacyWrites"]==[],
        lastReferenceRevoked=last["privacyWrites"]==[hidden],lostResponse=lost["code"],retryWrites=len(retried["privacyWrites"]),
        restoredPolicy=restored["privacy"]["privacy_type"],concurrent=sorted(r["code"] for r in results),releasedText=True),indent=2))
    write_actions(revision, "privacy", [dict(command="programme." + retry["action"], status=retried["code"])])
    print("PASS: plain embed in two courses, local closure, ownership, lost response, retry, restore domains and concurrent publication")

output(*role,"grant",data=email)
try:
    verify()
finally:
    output(*role,"revoke",data=email)
