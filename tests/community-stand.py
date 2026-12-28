"""Exercise admission, rights expiry and provider failures on an isolated, controlled stand."""
from cabinet_fixture import publish_sample_course, publish_test_offer
from pathlib import Path
import time
import json
import re
from urllib.request import Request, urlopen
from uuid import uuid4
from cabinet_fixture import cookie, sql, web
from identity_fixture import account, begin, bot, decide, expect, output, prefix, revision, start, status, updates, user
from community_purchase import provider_state_file as statefile, start_provider_state, patch_provider_state as patch, purchase, wait, submit_join, submit_event

targets=[dict(id=f"00000000-0000-4000-8000-0000000000{38+i}",title=title) for i,title in enumerate(("Новости курса","Практикум","Клубная группа"))]
def read():return json.loads(output("docker","exec",bot,"cat",statefile))
channel,group="-1003800","-1003801"
start_provider_state(dict(members={channel+":"+str(user):"member"},events=[]))
email,buyer,cid,mid,order=purchase(targets, entry_contact=user)
path="community/"+cid
def rows(session=buyer):return [row["state"] for row in expect(200,path,session=session)[1]["rows"]]
assert rows()==["preparing","preparing"]
_,stranger=account()
expect(404, "commerce/orders/" + order + "/status", session=stranger)
assert rows(stranger)==[]
expect(403,path+"/"+targets[1]["id"],{},stranger)
proof,token=begin("link",buyer)
start(user,token)
decide(user,proof)
expect(200,prefix+"complete",proof,buyer)
assert rows()==["member","outside"]
proof, token = begin("login", email=email)
start(user, token)
decide(user, proof)
second_session = cookie(expect(200, prefix + "complete", proof)[0])
assert second_session != buyer and rows(second_session) == ["member", "outside"]
assert expect(200, path, session=second_session)[1]["linked"]
# Open the transaction email in a separate session signed in through the linked bot.
mailbox = status["mailboxUrl"] + "/api/v1/"
def purchase_letter():
    with urlopen(mailbox + "messages", timeout=5) as response:
        return next((message["ID"] for message in json.load(response)["messages"]
                     if message["Subject"] == "Покупка доступна"
                     and any(to["Address"] == email for to in message["To"])), None)
with urlopen(mailbox + "message/" + wait(purchase_letter), timeout=5) as response:
    order_link = re.search(r"https?://[^\s]+", json.load(response)["Text"]).group()
assert order_link == web + "/orders/" + order
with urlopen(Request(order_link, headers={"Cookie": second_session}), timeout=5) as response:
    assert 'href="/courses/' + cid + '?published=1"' in response.read().decode()
lesson_path = "courses/" + cid + "/lessons/" + mid
expect(200, lesson_path + "/progress", {"completed": True}, buyer)
assert expect(200, lesson_path, session=second_session)[1]["completed"]
proof_dir = Path(".evidence") / ("stand-" + revision)
proof_dir.mkdir(parents=True, exist_ok=True)
(proof_dir / "cross-device.json").write_text(json.dumps({
    "revision": revision, "provider": "controlled", "mail": "Mailpit",
    "markedBotOffer": True, "separateEmailAndTelegramSessions": True, "physicalDevices": False,
    "mailOrderOpenedInTelegramSession": True, "sharedLessonCompletion": True,
    "communitiesInSecondSession": rows(second_session)
}, indent=2))

assert len(expect(200,"community/club",session=buyer)[1]["rows"])==1
expect(200,"courses/"+cid+"/lessons/"+mid,session=buyer)
invite_path=path+"/"+targets[1]["id"]
def invite():return expect(200,invite_path,{},buyer)[1]["url"]
def submit(url,person,update,chat=group,*,date=None):
    return submit_join(url,person,update,chat,date=date)
def locally_finished(uid):
    wait(lambda:sql("SELECT finished AND NOT approved FROM community_join_requests WHERE update_id=:'u'",u=uid)=="t")
    assert not any(event[0]=="declineChatJoinRequest" for event in read()["events"])
link=invite()
uid=next(updates)
assert submit(link,user+1,uid)
locally_finished(uid)
assert rows()==["member","outside"]
sql("UPDATE community_invitations SET expires=now()-interval '1 second' WHERE chat=:'g'",g=group)
uid=next(updates)
assert submit(link,user,uid)
locally_finished(uid)
assert rows()==["member","outside"]
patch(failApproval=True)
fresh=invite()
assert fresh!=link
worker=status["project"]+"-worker-1"
output("docker","stop",worker)
try:
    older,restarted=next(updates),next(updates)
    uid=next(updates)
    stamp=int(time.time())
    assert submit(fresh,user,uid,date=stamp) and not submit(fresh,user,uid,date=stamp)
    # Legacy updates omit Telegram's date. Move only this saved cursor to the
    # preceding second so a redelivery deterministically gets a later fallback.
    legacy={"event":{"chat":{"id":int(group)},"from":{"id":user,"is_bot":False},
                     "invite_link":{"invite_link":fresh}},"updateId":next(updates)}
    assert submit_event(legacy)
    def preceding_second(update):
        return sql("UPDATE community_source_cursor SET occurred_at=occurred_at-1 WHERE bot='controlled' AND update_id=:'u' RETURNING occurred_at",u=update)
    def cursor(update):
        return sql("SELECT occurred_at FROM community_source_cursor WHERE bot='controlled' AND update_id=:'u'",u=update)
    previous=preceding_second(legacy["updateId"])
    assert previous and not submit_event(legacy) and cursor(legacy["updateId"])==previous
    assert rows()==["member","requested"]
    # The same person applies by somebody else's invitation. Without a date an earlier number
    # changes nothing. A later date wins even after Telegram restarts its numbers, and then
    # the request that this buyer's right had opened is given up.
    def foreign(update,**date):
        return submit_event({"event":{**legacy["event"],**date,"invite_link":{"invite_link":"https://t.me/+ForeignInvite"}},"updateId":update})
    def request(update):
        return sql("SELECT finished,released FROM community_join_requests WHERE bot='controlled' AND update_id=:'u'",u=update)
    assert not foreign(older) and cursor(legacy["updateId"])==previous
    assert request(legacy["updateId"])=="f|f" and rows()==["member","requested"]
    assert not foreign(restarted,date=stamp+1) and cursor(restarted)==str(stamp+1)
    assert request(legacy["updateId"])=="t|t" and rows()==["member","outside"]
    uid=next(updates)
    replacement={**legacy,"updateId":uid}
    assert submit_event(replacement)
    previous=preceding_second(uid)
    assert previous and not submit_event(legacy) and cursor(uid)==previous
    assert sql("SELECT NOT finished AND NOT released FROM community_join_requests WHERE bot='controlled' AND update_id=:'u'",u=uid)=="t"
    assert rows()==["member","requested"]
finally:output("docker","start",worker)
wait(lambda:any(e==["unavailable",group,str(user)] for e in read()["events"]))
assert rows()==["member","requested"]
patch(failApproval=False)
sql("UPDATE community_join_requests SET retry_after=now() WHERE update_id=:'u'",u=uid)
wait(lambda:rows()==["member","member"])
assert sql("SELECT finished FROM community_join_requests WHERE update_id=:'u'",u=uid)=="t"
data=read()
assert data["events"].count(["approveChatJoinRequest",group,str(user)])==1
patch(members={group+":"+str(user):"left"})
assert rows()==["member","outside"]
late=invite()
assert late!=fresh
output("docker","stop",worker)
try:
    late_update=next(updates)
    assert submit(late,user,late_update)
    # Telegram already holds the replacement; its update has not reached the API.
    patch(pendingManual={group:str(user)})
    sql("UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'o' AND target_id=:'g'",o=order,g=targets[1]["id"])
finally:output("docker","start",worker)
locally_finished(late_update)
assert read()["pendingManual"]=={group:str(user)}
assert read()["events"].count(["approveChatJoinRequest",group,str(user)])==1
assert rows()==["member"]
sql("UPDATE access_purchase_rights SET expires_at=now()+interval '30 days' WHERE purchase_id=:'o' AND target_id=:'g'",o=order,g=targets[1]["id"])
patch(members={group+":"+str(user):"kicked"})
assert rows()==["member","restricted"]
assert expect(200,invite_path,{},buyer)[1]==dict(state="restricted")
for flag in ("noAdmin","offline"):
    patch(**{flag:True})
    assert rows()==["unavailable","unavailable"]
    expect(200,"courses/"+cid+"/lessons/"+mid,session=buyer)
    patch(**{flag:False})
# Model a second existing grant and move the expiry clock for each source separately.
sql("INSERT INTO access_purchase_rights SELECT :'other',account_id,kind,target_id,NULL FROM access_purchase_rights WHERE purchase_id=:'o' AND target_id=:'g'; UPDATE access_purchase_rights SET expires_at=now() WHERE purchase_id=:'o' AND target_id=:'g'",other=str(uuid4()),o=order,g=targets[1]["id"])
assert rows()==["member","restricted"]
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE target_id=:'g'",g=targets[1]["id"])
assert rows()==["member"]
expect(403,invite_path,{},buyer)
expect(200,"courses/"+cid+"/lessons/"+mid,session=buyer)
print("PASS",revision,"PostgreSQL controlled: independent chats, identity, membership, forwarded/expired/reissued invite, pending and duplicate, leave, restrictions, loss of bot rights, outage, union and final expiry")

# A support-approved full refund is applied independently to each Telegram target.
# The same buyer has another paid grant for the channel and the course.
from support_bank_fixture import setup as setup_bank, notify as bank_notice, attempt as bank_attempt, order_row
setup_bank()
support_email, support_owner = account()
api_container = status["project"] + "-api-1"
role = ["docker", "exec", "-i", api_container, "node", "dist/apps/server/author.js"]
output(*role, "grant", data=support_email)
try:
    course_part = dict(kind="course", id=cid, title="Упражнения", days=None)
    channel_part = dict(kind="community", id=targets[0]["id"], title="Новости", days=None)
    group_part = dict(kind="community", id=targets[1]["id"], title="Практикум", days=None)

    def paid_bundle(parts, amount):
        offer = publish_test_offer(dict(title="Участие в курсе", amount=amount, parts=parts), support_owner)
        oid = str(uuid4())
        expect(200, "commerce/orders", dict(id=oid, offer=offer["id"]), buyer)
        payment = bank_attempt(buyer, oid, amount, "test")
        assert bank_notice(payment) == (200, "OK")
        wait(lambda: order_row(buyer, oid)["issued"])
        return payment

    def full_refund(payment):
        result = expect(200, "support", dict(action="refund", connection="test",
                        external_id=payment["reference"]), support_owner)[1]
        assert result["status"] == "confirmed"

    # Remove the previous payment's active channel right via the support operation itself.
    old = expect(200, "support", dict(action="read", id=order), support_owner)[1]["payments"][0]
    full_refund({"reference": old["externalId"]})
    both = paid_bundle([course_part, channel_part, group_part], 37311)
    extra = publish_sample_course(support_owner, "Второй курс")
    channel_only = paid_bundle([course_part, {**course_part, "id": extra}, channel_part], 37312)
    patch(members={group+":"+str(user):"left",channel+":"+str(user):"left"},events=[])
    assert rows() == ["outside", "outside"]
    group_invite = invite()
    channel_path = path + "/" + targets[0]["id"]

    full_refund(both)
    assert rows() == ["outside"]
    expect(403, invite_path, {}, buyer)
    uid=next(updates)
    assert submit(group_invite,user,uid)
    locally_finished(uid)
    channel_invite = expect(200, channel_path, {}, buyer)[1]["url"]
    assert submit(channel_invite, user, next(updates), chat=channel)
    wait(lambda: ["approveChatJoinRequest", channel, str(user)] in read()["events"])
    expect(200, "courses/"+cid+"/lessons/"+mid, session=buyer)
    full_refund(channel_only)
    assert not rows()
    expect(403, channel_path, {}, buyer)
    expect(403, "courses/"+cid+"/lessons/"+mid, session=buyer)
finally:
    output(*role, "revoke", data=support_email)
print("PASS", revision, "support refund: revoked group admission declined; independent channel admission approved; last grant revoked")

_,member,_,_,standalone_order=purchase([targets[1]],standalone=True)
target=targets[1]["id"]
with urlopen(Request(web+"/orders/"+standalone_order,headers={"Cookie":member})) as response:
    assert f'href="/communities/{target}"' in response.read().decode()
assert [r["id"] for r in expect(200,"community/target-"+target,session=member)[1]["rows"]] == [target]
assert expect(200,"community/target-"+target,session=stranger)[1]["rows"] == []

proof_dir = Path(".evidence")
reference = f"stand-{revision}/course-sale-67.json"
report = proof_dir / reference
report.parent.mkdir(parents=True, exist_ok=True)
observed = {
    "revision": revision, "provider": "controlled", "database": "PostgreSQL",
    "markedOfferAndFreeFile": True, "failedPaymentRetried": True,
    "duplicateConfirmationOneSale": True, "issuedOrderOpensProgramme": True,
    "receiptUpdatesInHistory": True, "linkedTelegramInSecondSession": True,
    "physicalDevices": False,
    "membershipObserved": True, "expiredInvitationAndRejoin": True,
    "independentRightPreserved": True,
}
report.write_text(json.dumps(observed, ensure_ascii=False, indent=2) + "\n")
print(json.dumps(observed, ensure_ascii=False))
