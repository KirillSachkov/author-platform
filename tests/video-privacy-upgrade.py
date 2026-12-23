"""Run before/after material migrations in a disposable database on a stand or local PostgreSQL."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from uuid import uuid4

args=argparse.ArgumentParser()
args.add_argument("--stand",action="store_true")
stand=args.parse_args().stand
database="upgrade_"+uuid4().hex
if stand:
    status=json.loads(subprocess.check_output(["./stand","status"],text=True))
    assert status["owned"] and status["health"]=="ready"
    assert status["revision"]==subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
    prefix=["docker","exec","-i",status["project"]+"-postgres-1","psql","-U","platform"]
else:
    prefix=["psql"]

def sql(statement,*,admin=False,**variables):
    options=[item for k,v in variables.items() for item in ("-v",k+"="+str(v))]
    return subprocess.check_output([*prefix,*([] if admin else ["-d",database]),"-XAtq","-v","ON_ERROR_STOP=1",*options],text=True,
        input=statement).strip()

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

sql("CREATE DATABASE "+database,admin=True)
try:
    connections = sorted(Path("apps/server/modules/delegation/migrations").glob("*.sql"))
    apply([Path("apps/server/modules/identity/migrations/001-identity.sql"), connections[0]])
    token="a"*43
    sql("""INSERT INTO identity."user"(id,name,email,"createdAt","updatedAt") VALUES ('test','Автор','author@example.test',now(),now());
        INSERT INTO identity.author(user_id) VALUES ('test');
        INSERT INTO delegation_connections(account_id,fingerprint) VALUES ('test',:'fingerprint')""",fingerprint=hashlib.sha256(token.encode()).hexdigest())
    # The fixture must keep authenticating with the pre-upgrade connection.
    apply(connections[1:])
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
    deleted_alias=ready(lesson(False),owner=old_project)
    deleted_owner=ready(lesson(),external=deleted_alias["external"])
    sql("UPDATE materials_video_uploads SET deleting=true,deleted=true,delete_requested=true,embed=NULL WHERE id=:'id'",id=deleted_owner["id"])
    lost_alias=ready(lesson(False),owner=old_project)
    lost_owner=ready(lesson(),external=lost_alias["external"])
    sql("UPDATE materials_video_uploads SET deleting=true,delete_requested=true,init_sent=true WHERE id=:'id'",id=lost_owner["id"])
    batch_material=lesson(False)
    batch=[ready(batch_material),ready(batch_material)]
    apply(p for p in migrations if p.name>="007")
    sql("DELETE FROM materials_published_videos WHERE recording=:'id'",id=alias["id"])
    fixture=Path("tests/video-privacy-upgrade.mjs").read_text()
    env=dict(os.environ,PGDATABASE=database)
    node=["node","--input-type=module","-e",fixture]
    if stand:
        node=["docker","exec","-i","-e","PGDATABASE="+database,"-e","PGUSER=platform","-w","/app/dist/apps",status["project"]+"-api-1",*node]
    subprocess.run(node,cwd=None if stand else "dist/apps",env=env,check=True,text=True,
        input=json.dumps(dict(project=project,token=token,retired=retired,alias=alias,owner=owner,batch=batch,deletedAlias=deleted_alias,lostAlias=lost_alias)))
    assert sql("SELECT embed_privacy_state||':'||(embed_privacy_before->>'privacy_type') FROM materials_video_uploads WHERE id=:'id'",id=owner["id"])=="closed:custom"
    assert sql("SELECT count(*) FROM materials_video_uploads WHERE material=:'m' AND embed_privacy_state='closed'",m=batch_material)=="2"
    assert sql("SELECT embed_privacy_state FROM materials_video_uploads WHERE id=:'id'",id=deleted_alias["id"])=="original"
    assert sql("SELECT deleted FROM materials_video_uploads WHERE id=:'id'",id=lost_owner["id"])=="t"
    print("PASS: alias pending blocks deletion; confirmed legacy deletion clears alias; pre-007 retired recording, canonical alias, open reference, DRM, incomplete upload, bounded batch and repeat")
finally:
    sql("DROP DATABASE "+database,admin=True)
