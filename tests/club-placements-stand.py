"""Private links in a programme, including direct access to an open lesson."""
from pathlib import Path
from uuid import uuid4
import json
from cabinet_fixture import account, expect, sql, output, revision, status

from cabinet_fixture import cookie
if sql("SELECT count(*) FROM identity.author WHERE user_id='local-author'") == "1":
    email, author = None, cookie(expect(200, "auth/local-role", dict(role="author"))[0])
else:
    email, author = account()
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
bundle = json.loads(Path("tests/fixtures/club-library.json").read_text())
bundle["id"] = "case-" + uuid4().hex
key = dict(id=bundle["id"], version=bundle["version"])
link = dict(kind="clubComponent", bundleId=key["id"], componentId="review", text="Закрытое пояснение")
library = "courses/club-library/author"

def command(path, action, code=200, **args):
    return expect(code, path, dict(action=action, **args), author)[1]

def run():
    cid = command("courses", "create", title="Контрольный курс")["id"]
    mid = command("courses", "addLesson", courseId=cid, version=1, title="Проверка", text="Открытый текст", publish=True)["materialId"]
    command("courses", "publishProgramme", courseId=cid, version=2)
    user = expect(200, "account", session=buyer)[1]["accountId"]
    def grant(kind):
        sql("""INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
               VALUES (gen_random_uuid(),:'u',:'kind',:'cid',now()+interval '1 month')""",
            u=user, kind=kind, cid=cid)
    grant("course")
    command(library, "uploadBundle", bundle=bundle)
    command("materials", "append", 404, materialId=mid, body=link)
    command(library, "publishBundle", **key, expectedRevision=0)
    expect(403, library, dict(action="components"), buyer)
    command("materials", "append", 404, materialId=mid, body=dict(link, componentId="unknown"))
    block = command("materials", "append", materialId=mid, body=link)["draft"]["blocks"][-1]
    assert block["body"] == link
    def publish(opened):
        info = command("materials", "read", materialId=mid)["publication"]
        lesson = dict(materialId=mid, version=info["version"],visibility=dict(open=opened, expectedGeneration=info["generation"]))
        command("courses", "publishLessons", lessons=[lesson])
    def check(session, visible, course=True):
        for prefix in (["", f"courses/{cid}/"] if course else [""]):
            result = expect(200, prefix+"lessons/"+mid, session=session)[1]
            data = json.dumps(result, ensure_ascii=False)
            for field in [link["text"], block["id"], key["id"], "clubComponent", "componentId", "Разбор"]:
                assert (field in data) == visible, (field,visible)
            assert "instructions" not in data
            if visible:
                assert len(result["components"]) == 1
                assert result["components"][0]["componentId"] == "review"
    publish(False)
    # cedd639b reads a strict resource body, then drops it unless its UUID
    # resolves to a published resource. Check both snapshots before any filtering.
    for table in ["materials_drafts","materials_publications"]:
        raw = json.loads(sql(f"SELECT blocks FROM {table} WHERE id=:'mid'",mid=mid))
        stored = raw[-1]["body"]
        assert set(stored) == {"kind","resourceId","text"} and stored["kind"] == "resource" and stored["text"]
        assert key["id"] not in str(raw) and link["text"] not in str(raw)
        assert not sql("SELECT id FROM catalogue_resources WHERE published IS NOT NULL AND id=:'ref'::uuid",ref=stored["resourceId"])
    check(buyer,False)
    publish(True)
    check(None,False,False)
    check(buyer,False)
    grant("club")
    check(buyer,True)
    command(library, "hideBundle", **key, expectedRevision=1)
    check(buyer,False)
    command(library, "publishBundle", **key, expectedRevision=2)
    check(buyer,True)
    sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'u' AND kind='club'",u=user)
    check(buyer,False)
    command("materials","removeResource",materialId=mid,blockId=block["id"],version=block["version"])
    publish(True)
    grant("club")
    check(buyer,False)
    command(library,"hideBundle",**key,expectedRevision=3)

if email: output(*role,"grant",data=email)
try:
    run()
finally:
    if email: output(*role,"revoke",data=email)
print(json.dumps(dict(revision=revision, passed=True)))
