"""Prepare the private transfer map using the ordinary author operations."""

import json
from pathlib import Path
from uuid import uuid4
from http.client import HTTPConnection
from urllib.parse import urlparse
from identity_fixture import account, expect, output, status, web


def stage_import_library():
    email, author = account()
    api = status["project"] + "-api-1"
    role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]

    def material(action, **fields):
        return expect(200, "materials", dict(action=action, **fields), author)[1]

    def course(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), author)[1]

    output(*role, "grant", data=email)
    try:
        mid = material("create", title="Репетиция светового рисунка")["id"]
        block = material("append", materialId=mid, body=dict(kind="video", text="Работа с тенью"))[
            "draft"
        ]["blocks"][-1]["id"]
        request = dict(
            action="video_start",
            materialId=mid,
            blockId=block,
            bytes=15,
            filename="synthetic.mp4",
            fingerprint="b" * 64,
        )
        fixture = dict(
            command=request,
            project="00000000-0000-4000-8000-000000000034",
            external=str(uuid4()),
            state="done",
            cookie=author,
        )
        value = json.loads(
            output(
                "docker",
                "exec",
                "-i",
                "-w",
                "/app/dist/apps",
                api,
                "node",
                "--input-type=module",
                "-e",
                Path("tests/video-provider-fixture.mjs").read_text(),
                data=json.dumps(fixture),
            )
        )
        assert value["code"] == 200
        recording = json.loads(value["body"])["attempt"]["id"]
        # Protected playback is checked independently. This recording is public.
        film = mid
        film_version = material("read", materialId=film)["publication"]["version"]
        mid = material("create", title="Репетиция светового рисунка. Разбор")["id"]
        material(
            "append",
            materialId=mid,
            body=dict(kind="text", style="paragraph", text="Закрытая синтетическая глава"),
        )
        version = material("read", materialId=mid)["publication"]["version"]
        course(
            "publishLessons",
            lessons=[
                dict(
                    materialId=film,
                    version=film_version,
                    visibility=dict(open=True, expectedGeneration=0),
                ),
                dict(
                    materialId=mid,
                    version=version,
                    visibility=dict(open=False, expectedGeneration=0),
                ),
            ],
        )
        cid = course("create", title="Независимая программа")["id"]
        extra = course(
            "addLesson", courseId=cid, version=1, title="Другая глава", text="Заметки", publish=True
        )["materialId"]
        course("publishProgramme", courseId=cid, version=2)
        extra_version = material("read", materialId=extra)["publication"]["version"]
        mapping = dict(
            courses=[dict(id="course", target=cid, materials=["extra"])],
            materials=[
                dict(id="lesson", target=mid, version=version, open=False, slug="first-light"),
                dict(id="extra", target=extra, version=extra_version, open=False, slug="further"),
                dict(id="film", target=film, version=film_version, open=True, slug="view"),
            ],
            recordings=[dict(id="take", material="film", target=recording)],
        )
        return mapping, cid, mid, film, block, recording
    finally:
        output(*role, "revoke", data=email)


def old_link(path, expected):
    conn = HTTPConnection(urlparse(web).netloc, timeout=10)
    try:
        conn.request("GET", "/materials/" + path)
        with conn.getresponse() as res:
            assert res.status == (302 if expected else 404), res.status
            assert res.getheader("Location") == expected
            assert "Репетиция" not in res.read().decode()
    finally:
        conn.close()


def check_existing_chat(user, session):
    from community_purchase import start_provider_state, provider_state_file
    from identity_fixture import bot

    # In the full harness the community API calls the separate Telegram process.
    if bot.endswith("-telegram-1"):
        members = {"-1003802:" + str(user): "member"}
        start_provider_state(dict(members=members, events=[]))
        assert expect(200, "community/club", session=session)[1]["rows"][0]["state"] == "member"
        observed = json.loads(output("docker", "exec", bot, "cat", provider_state_file))
        assert observed["members"] == members
        assert not any(
            e[0] in ("createChatInviteLink", "banChatMember", "approveChatJoinRequest")
            for e in observed["events"]
        )
        return True
    # A light stand only runs the API. Use the same admission operation with
    # a controlled Telegram observation and the actual imported account.
    result = output(
        "docker",
        "exec",
        bot,
        "node",
        "--input-type=module",
        "-e",
        """
       import {communityOperation} from './dist/apps/telegram/community.js';
       import {communityRights} from './dist/apps/server/modules/access/index.js';
       const [account,person]=process.argv.slice(1);
       const rights=await communityRights(account);
       if(!rights.has('00000000-0000-4000-8000-000000000040'))throw Error("No club community");
       const call=async(method,body)=>{
         if(method!=='getChatMember'||body.chat_id!=='-1003802')throw Error('Unexpected change');
         return body.user_id==='100'?{status:'administrator',can_invite_users:true}:{status:'member'};
       };
       console.log((await communityOperation(call,'100',{action:'invite',chat:'-1003802',person})).state);
    """,
        expect(200, "account", session=session)[1]["accountId"],
        str(user),
    )
    assert result == "member", result
    return False


def transfer_entry(user, *, active):
    """Drive only the real handlers. No interaction with the Telegram network."""
    from identity_fixture import bot

    endpoint = web + "/account"
    script = """
      import {oldBotRedirect} from './dist/apps/telegram/update.js';
      import {processUpdate,delivery} from './dist/apps/telegram/delivery.js';
      const id=Number(process.argv[1]),from={id,is_bot:false},chat={id,type:'private'};
      const message=text=>({update_id:41,message:{chat,from,text}});
      const button={update_id:42,callback_query:{id:'old',message:{chat},from,data:'private-claim'}};
      const links=[];
      for(const src of [message('/help'),message('/start old-claim'),button]){
        const reply=oldBotRedirect(src,'controlled_club_bot');
        const url=new URL(reply.reply_markup.inline_keyboard[0][0].url);
        const current=await processUpdate(message('/start '+url.searchParams.get("start")));
        const {text,reply_markup}=JSON.parse(delivery(current.chat,current.reply).body);
        links.push({link:url.href,text,buttons:reply_markup.inline_keyboard});
      }
      console.log(JSON.stringify(links));
    """
    links = json.loads(
        output(
            "docker",
            "exec",
            "-e",
            "TELEGRAM_ACCOUNT_URL=" + endpoint,
            bot,
            "node",
            "--input-type=module",
            "-e",
            script,
            str(user),
        )
    )
    assert len(links) == 3
    for target in links:
        assert target["link"] == "https://t.me/controlled_club_bot?start=transfer"
        assert target["text"] == (
            "Доступ к платформе открыт." if active else "Войди на платформу через Telegram."
        )
        assert target["buttons"] == [[{"text": "Открыть платформу", "url": endpoint}]]
        assert "claim" not in target["text"]


def check_old_lesson(session, mid, buyer):
    from support_bank_fixture import wait
    from identity_fixture import sql
    from club_tariff_browser import tariff_browser

    with tariff_browser("transfer-151") as (browser, login, capture, proof):
        browser("set", "viewport", "390", "844")
        browser("open", web + "/materials/first-light")
        browser("wait", "--text", "Войди, чтобы открыть курс")
        assert (
            browser("get", "attr", "[data-learning-sign-in]", "href")
            == web + "/account?returnTo=%2Flessons%2F" + mid
        )
        assert "Закрытая синтетическая глава" not in browser("get", "text", "body")
        capture("transfer-visitor")
        browser("record", "start", str((proof / "transfer.webm").resolve()))
        login(session, "/materials/first-light")
        browser("wait", "--text", "Закрытая синтетическая глава")
        assert browser("get", "url").split("?")[0] == web + "/lessons/" + mid
        wait(
            lambda: sql(
                "SELECT visit IS NOT NULL FROM learning_lessons WHERE account_id=:'u' AND material=:'m'",
                u=buyer,
                m=mid,
            )
            == "t"
        )
        label = browser("get", "text", "body")
        assert "Личная выдача" not in label and "Получен в боте" not in label
        capture("transfer-lesson")
        browser("open", web + "/club")
        browser(
            "wait",
            "--fn",
            "/бессрочн|без ограничения срока|навсегда/i.test(document.body.textContent)",
        )
        capture("transfer-club")
        browser("record", "stop")


def check_bases(buyer, mid, cid, room):
    email, author = account()
    role = [
        "docker",
        "exec",
        "-i",
        status["project"] + "-api-1",
        "node",
        "dist/apps/server/author.js",
    ]
    output(*role, "grant", data=email)
    try:
        card = expect(200, "support", dict(action="student", accountId=buyer), author)[1]
        bundles = [{r["target"] for r in b["rights"]} for b in card["bases"]]
        assert {cid, room} in bundles
        assert sum(mid in b for b in bundles) == 1
    finally:
        output(*role, "revoke", data=email)
