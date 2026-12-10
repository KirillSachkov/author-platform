"""Check configured introductions and separate chat grants on an owned PostgreSQL stand."""
import json
from uuid import uuid4
from cabinet_fixture import account, expect, output, sql, status

_, reader = account()
who = expect(200,"account",session=reader)[1]["accountId"]
course, lesson, group = (str(uuid4()) for _ in range(3))
config = {"introductions": {course: {"text":"Введение курса"}, "club":{"text":"Введение клуба"}},
          "targets":[{"id":group,"scope":course,"chat":"-1002863","title":"Обсуждение","kind":"group"}]}

club_group = str(uuid4())
config["targets"].append({**config["targets"][0], "id":club_group, "scope":"club"})

# Supply a per-run configuration to the public request handler in the same API build.
def read(scope):
    script = """
      import {handleCommunity} from './dist/apps/server/modules/community/index.js';
      const input = []; for await (const chunk of process.stdin) input.push(chunk);
      const {scope,cookie} = JSON.parse(Buffer.concat(input).toString());
      const result = await handleCommunity(new Request('http://api/api/v1/community/'+scope,{headers:{cookie}}));
      if (!result.ok) throw Error('Unexpected status '+result.status);
      console.log(JSON.stringify(await result.json()));
    """
    return json.loads(output("docker","exec","-i","-e","COMMUNITY_SETTINGS="+json.dumps(config),
        status["project"]+"-api-1","node","--input-type=module","-e",script,data=json.dumps({"scope":scope,"cookie":reader})))

sql("INSERT INTO access_material_grants(account_id,material_id) VALUES (:'a',:'m')",a=who,m=lesson)
assert read("mine")["rows"] == []
assert read(course)["introduction"] is None
assert read("club")["introduction"] is None
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES (:'p',:'a','community',:'g')",p=str(uuid4()),a=who,g=group)
reply=read(course)
assert reply["introduction"] is None and [r["id"] for r in reply["rows"]] == [group]
sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'a',:'c')",a=who,c=course)
assert read(course)["introduction"] == config["introductions"][course]
sql("""INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
       VALUES (:'p',:'a','club',:'c',now()+interval '1 day')""", p=str(uuid4()), a=who, c=str(uuid4()))
assert read("club")["introduction"] == config["introductions"]["club"]
def home_targets():
    return [r["id"] for r in read("mine")["rows"]]

assert home_targets() == [group]
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES (:'p',:'a','community',:'g')",p=str(uuid4()),a=who,g=club_group)
assert len(home_targets()) == 1
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE account_id=:'a' AND target_id=:'g'",a=who,g=group)
assert home_targets() == [club_group]
sql("UPDATE access_purchase_rights SET revoked_at=now() WHERE account_id=:'a' AND target_id=:'g'",a=who,g=club_group)
assert home_targets() == []
print("PASS: separate material, chat, course and membership rights for introductions")
