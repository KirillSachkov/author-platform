"""Run before/after material migrations in a disposable schema on a stand or local PostgreSQL."""
import argparse
import json
import os
from pathlib import Path
import subprocess
from uuid import uuid4

args=argparse.ArgumentParser()
args.add_argument("--stand",action="store_true")
stand=args.parse_args().stand
schema="upgrade_"+uuid4().hex
if stand:
    status=json.loads(subprocess.check_output(["./stand","status"],text=True))
    assert status["owned"] and status["health"]=="ready"
    assert status["revision"]==subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
    prefix=["docker","exec","-i",status["project"]+"-postgres-1","psql","-U","platform"]
else:
    prefix=["psql"]

def sql(statement,**variables):
    options=[item for k,v in variables.items() for item in ("-v",k+"="+str(v))]
    return subprocess.check_output([*prefix,"-XAtq","-v","ON_ERROR_STOP=1",*options],text=True,
        input="SET search_path TO "+schema+";\n"+statement).strip()

migrations=sorted(Path("apps/server/modules/materials/migrations").glob("*.sql"))
def apply(files):
    for path in files:
        sql("BEGIN;\n"+path.read_text()+"\nCOMMIT;")

project,old_project=str(uuid4()),str(uuid4())
def lesson(opened=None):
    mid=sql("INSERT INTO materials_drafts(title) VALUES ('Синтетический урок') RETURNING id;")
    if opened is not None:
        sql("INSERT INTO materials_publications(id,title,version,blocks,open) VALUES(:'m','Текст',1,'[]',:'opened')",m=mid,opened=str(opened).lower())
    return mid

def ready(mid,external=None,owner=None,encrypted=False,state="ready"):
    external=external or str(uuid4())
    rid=sql("""INSERT INTO materials_video_uploads(material,block,external,project,filename,bytes,fingerprint,state,embed,encrypted)
        VALUES(:'m',gen_random_uuid(),:'ext',:'project','synthetic.mp4',1,'a',:'state','https://kinescope.io/embed/lesson',:'encrypted') RETURNING id""",
        m=mid,ext=external,project=owner or project,state=state,encrypted=str(encrypted).lower())
    return dict(id=rid,external=external,material=mid)

def bind(row):
    sql("INSERT INTO materials_published_videos(material,block,recording) SELECT material,block,id FROM materials_video_uploads WHERE id=:'id'",id=row["id"])

sql("CREATE SCHEMA "+schema)
try:
    apply(p for p in migrations if p.name<"007")
    mid=lesson(True)
    retired=ready(mid)
    bind(retired)
    sql("""DELETE FROM materials_published_videos WHERE recording=:'id';
        UPDATE materials_video_uploads SET attached=false WHERE id=:'id'""",id=retired["id"])
    live=ready(mid)
    bind(live)
    alias=ready(lesson(False),owner=old_project)
    bind(alias)
    owner=ready(lesson(),alias["external"])
    ready(mid,live["external"],old_project)
    ready(mid,encrypted=True)
    ready(mid,state="processing")
    batch_material=lesson(False)
    batch=[ready(batch_material),ready(batch_material)]
    apply(p for p in migrations if p.name>="007")
    fixture=Path("tests/video-privacy-upgrade.mjs").read_text()
    env=dict(os.environ,PGOPTIONS="-c search_path="+schema)
    node=["node","--input-type=module","-e",fixture]
    if stand:
        node=["docker","exec","-i","-e","PGOPTIONS="+env["PGOPTIONS"],"-w","/app/dist/apps",status["project"]+"-api-1",*node]
    subprocess.run(node,cwd=None if stand else "dist/apps",env=env,check=True,text=True,
        input=json.dumps(dict(project=project,retired=retired,alias=alias,owner=owner,batch=batch)))
    assert sql("SELECT embed_privacy_state||':'||(embed_privacy_before->>'privacy_type') FROM materials_video_uploads WHERE id=:'id'",id=owner["id"])=="closed:custom"
    assert sql("SELECT count(*) FROM materials_video_uploads WHERE material=:'m' AND embed_privacy_state='closed'",m=batch_material)=="2"
    print("PASS: pre-007 retired recording, canonical alias, open reference, DRM, incomplete upload, bounded batch and repeat")
finally:
    sql("DROP SCHEMA "+schema+" CASCADE")
