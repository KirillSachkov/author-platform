"""On a fresh controlled stand, check actual Telegram membership after loss of club rights."""
import json
from uuid import uuid4

from club_terms_fixture import configure_club
from cabinet_fixture import sql
from controlled_evidence import report_passed
from community_purchase import provider_state_file as state_file, start_provider_state, patch_provider_state as patch, submit_join, submit_membership, wait
from identity_fixture import account, begin, bot, decide, expect, output, prefix, start, status, updates, user
from support_bank_fixture import attempt, notify, order_row, setup

club = "00000000-0000-4000-8000-000000000040"
alias = "00000000-0000-4000-8000-000000000041"
course_group = "00000000-0000-4000-8000-000000000039"
chat = "-1003802"
course_chat = "-1003801"
person = str(user)
stranger = str(user + 1)



def read():
    return json.loads(output("docker", "exec", bot, "cat", state_file))


def member(chat_id, who=person):
    return read()["members"].get(chat_id + ":" + who)


setup()
start_provider_state(dict(members={chat + ":" + stranger: "member"}, events=[]))
email, owner = account()
_, buyer = account()
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
output(*role, "grant", data=email)


def offer(title, parts):
    return expect(200, "commerce/offers", dict(title=title, amount=41000, parts=parts), owner)[1]["id"]


def payment(offer_id, state="paid"):
    order = str(uuid4())
    expect(200, "commerce/orders", dict(id=order, offer=offer_id), buyer)
    record = attempt(buyer, order, 41000, "test")
    assert notify(record, state=state) == (200, "OK")
    wait(lambda: order_row(buyer, order)["state"] == ("issued" if state == "paid" else "failed"))
    return record


def admit(target, chat_id):
    path = "community/target-" + target
    invitation = expect(200, path + "/" + target, {}, buyer)[1]["url"]
    assert submit_join(invitation, user, next(updates), chat_id)
    wait(lambda: member(chat_id) == "member")
    wait(lambda: expect(200, path, session=buyer)[1]["rows"][0]["state"] == "member")


def retained_by_alias():
    wait(lambda: sql("SELECT 1 FROM community_join_requests WHERE person=:'p' AND managed_target=:'t' AND NOT released",
                     p=person, t=alias) == "1", timeout=90)
    assert member(chat) == "member"
    assert expect(200, "community/target-" + alias, session=buyer)[1]["rows"][0]["state"] == "member"


def refund(record):
    result = expect(200, "support", dict(action="refund", connection="test",
                    external_id=record["reference"]), owner)[1]
    assert result["status"] == "confirmed"


try:
    configure_club(owner)
    proof, token = begin("link", buyer)
    start(user, token)
    decide(user, proof)
    expect(200, prefix + "complete", proof, buyer)
    group = lambda target: dict(kind="community", id=target, title="Группа", days=None)
    separate = payment(offer("Группа курса", [group(course_group)]))
    admit(course_group, course_chat)
    tariff = offer("Полгода в клубе", [dict(kind="club", id=club, title="Клуб", months=6, days=None)])
    first = payment(tariff)
    admit(club, chat)
    payment(tariff, state="failed")
    assert expect(200, "community/club", session=buyer)[1]["rows"][0]["state"] == "member"

    # Expiry with another paid basis retains the chat. Refunding that last basis removes it.
    independent_offer = offer("Отдельный доступ в клубную группу", [group(alias)])
    overlapping = payment(independent_offer)
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'", id=first["order"])
    # Wait until the worker has retained the managed admission under the remaining target.
    retained_by_alias()
    refund(overlapping)
    expect(403, "community/club/" + club, {}, buyer)
    wait(lambda: member(chat) == "left", timeout=90)

    refund(first)  # Close the expired period before the next independent scenario.

    # A failed removal must reconsider purchases confirmed before its retry.
    final = payment(tariff)
    admit(club, chat)
    patch(failRemoval=True)
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'", id=final["order"])
    wait(lambda: ["removalUnavailable", chat, person] in read()["events"], timeout=90)
    assert member(chat) == "member"
    expect(403, "community/club/" + club, {}, buyer)
    restored = payment(independent_offer)
    retained_by_alias()
    patch(failRemoval=False)
    sql("UPDATE access_purchase_rights SET expires_at=clock_timestamp() WHERE purchase_id=:'id'", id=restored["order"])
    wait(lambda: member(chat) == "left", timeout=90)
    refund(final)
    refunded = payment(tariff)
    admit(club, chat)
    patch(clear_events="removalUnavailable",failRemoval=True)
    hold="/tmp/community-refusal-hold-"+person
    output("docker","exec",bot,"touch",hold)
    try:
        refund(refunded)
        expect(403, "community/club/" + club, {}, buyer)
        wait(lambda: output("docker","exec",bot,"sh","-c",'test ! -f "$1.started" || echo observed',"_",hold),timeout=90)
        patch(failRemoval=False)
    finally:
        output("docker","exec",bot,"rm","-f",hold,hold+".started")
    wait(lambda: ["removalUnavailable",chat,person] in read()["events"])
    assert read()["failRemoval"] is False
    patch(failRemoval=False)
    assert ["removalUnavailable",chat,person] in read()["events"]
    wait(lambda: member(chat) == "left", timeout=90)
    assert member(chat, stranger) == "member" and member(course_chat) == "member"
    payment(tariff)
    admit(club, chat)
    refund(separate)
    wait(lambda: member(course_chat) == "left", timeout=90)
    assert member(chat) == "member" and member(chat, stranger) == "member"
    removals = [e for e in read()["events"] if e[0] == "unbanChatMember"]
    assert removals == [["unbanChatMember", chat, person]] * 3 + [["unbanChatMember", course_chat, person]]
    # Restore a historical invitation whose original physical chat has since been replaced.
    old_chat="-1003899"
    patch(members={old_chat+":"+person:"member",old_chat+":"+stranger:"member"})
    def old_command(action,who):
        return output("docker","exec",bot,"node","-e",
            """fetch('http://localhost:8081/community',{method:'POST',headers:{authorization:'Bearer '+process.env.TELEGRAM_INTERNAL_SECRET,'content-type':'application/json'},body:JSON.stringify(JSON.parse(process.argv[1]))}).then(r=>console.log(r.status))""",
            json.dumps(dict(chat=old_chat,person=who,action=action)))
    assert old_command("remove",stranger)=="403"
    sql("""UPDATE community_invitations i SET chat=:'old'
        FROM community_join_requests r WHERE r.digest=i.digest AND r.approved AND NOT r.released
        AND r.person=:'p' AND i.chat=:'chat'""",old=old_chat,p=person,chat=chat)
    wait(lambda: member(old_chat)=="left",timeout=90)
    assert member(old_chat,stranger)=="member" and member(chat)=="member"
    wait(lambda:old_command("remove",person)=="403")
    # An independent invitation supersedes the platform admission before its due review.
    sql("""UPDATE community_join_requests r SET released=false,retry_after=now()+interval '5 minutes'
        FROM community_invitations i WHERE r.digest=i.digest AND i.chat=:'old' AND i.person=:'p'""",old=old_chat,p=person)
    patch(members={old_chat+":"+person:"member"})
    assert submit_membership(old_chat,user,next(updates),"https://t.me/+IndependentInvite")
    assert old_command("remove",person)=="403" and member(old_chat)=="member"
finally:
    output(*role, "revoke", data=email)

report_passed(
    70,
    "club-community.json",
    [
        "Отказ банка не прервал участие. После истечения первого права сохранилось другое основание.",
        "После отзыва последнего права повторный запрос приглашения получил HTTP 403. Участник покинул группу.",
        "При повторе после ошибки удаления учтена новая покупка. После возврата за группу курса сохранилась клубная группа.",
        "Участник по независимому приглашению и другой участник остались в группе.",
    ],
)
