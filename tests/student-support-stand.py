"""Owner support through the web, delegated MCP, PostgreSQL and controlled providers on the light stand."""
from club_terms_fixture import configure_club
from controlled_evidence import report_passed
from cabinet_fixture import publish_test_offer
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from uuid import uuid4
import json
import os

from cabinet_fixture import account, expect, output, revision, sql, status, web
from stand_browser import browser_command, capture_viewport, reveal, sign_in
from support_bank_fixture import attempt, notify, profile, setup

assert os.getenv("TEST_LIGHT_STAND") == "1" and status["telegramMode"] == "controlled"
setup()
api = status["project"] + "-api-1"
owner_email, owner = account()
buyer_email, buyer = account()
role = ["docker", "exec", "-i", api, "node", "dist/apps/server/author.js"]
group = str(uuid4())
folder = Path(".evidence") / ("stand-" + revision) / "student-support"
folder.mkdir(parents=True, exist_ok=True)
browser_args = browser_command("support68")


def browser(*args):
    return output(*browser_args, *args)

def support(action,**fields):
    return expect(200,"support",dict(action=action,**fields),owner)[1]
def offer(title,parts):
    return publish_test_offer(dict(title=title,amount=12345,parts=parts),owner)["id"]
def purchase(product):
    order=str(uuid4())
    expect(200,"commerce/orders",dict(id=order,offer=product),buyer)
    payment=attempt(buyer,order,12345,"test")
    assert notify(payment)==notify(payment)==(200,"OK")
    return order
def run_node(script, *args, env=()):
    return output("docker","exec","-i",*env,api,"node","--input-type=module","-",*args,data=script)
def link(email,person):
    # Synthetic pre-existing confirmed link. Telegram authentication is covered by identity-stand.py.
    sql("""INSERT INTO identity.telegram_link(account_id,telegram_id,bot)
        SELECT id,:'person','controlled' FROM identity."user" WHERE email=:'email';""",email=email,person=person)
def capture(page, selector, text):
    for width,height in [(390,844),(1280,900)]:
        browser("set","viewport",str(width),str(height))
        reveal(browser, selector, text)
        capture_viewport(browser, folder / f"{page}-{width}.png", width, height)

output(*role,"grant",data=owner_email)
try:
    configure_club(owner)
    support("preferences",update={"sales":True,"renewals":True})
    course=expect(200,"courses",dict(action="create",title="Практика рисунка"),owner)[1]["id"]
    product=offer("Практика рисунка",[dict(id=course,kind="course",title="Практика рисунка",days=None),
                                    dict(id=group,kind="community",title="Группа рисунка",days=30)])
    duplicate=offer("Практика рисунка",[dict(id=course,kind="course",title="Другая версия",days=5)])
    owner_tg=str(uuid4().int%1000000000+1)
    buyer_tg=str(int(owner_tg)+1)
    link(owner_email,owner_tg)
    order=purchase(product)
    read={"action":"read","id":order}
    request=dict(action="previewGrant",offer=product,recipients=dict(list=[buyer_email]),days=30,
                 startsAt="2026-03-01T10:00:00.000Z",reason="Поддержка")
    grant=dict(request,action="applyGrant",token=support(**request)["token"],idempotencyKey=str(uuid4()))
    for cmd in [read,grant,{"action":"preferences"},{"action":"remind","id":order,"idempotencyKey":str(uuid4())}]:
        expect(401,"support",cmd)
        expect(403,"support",cmd,buyer)
    # This light stand has no worker. Dispatch the real worker job with controlled Telegram HTTP responses.
    telegram_script="""
    const messages=[];
    const original=globalThis.fetch;
    globalThis.fetch=async (url,options)=>{
      if(String(url)==='http://telegram:8081/funnel-delivery'){
        messages.push(JSON.parse(options.body).delivery);
        return new Response(JSON.stringify('delivered'),{headers:{'X-Telegram-Dispatch':'started'}});
      }
      return original(url,options);
    };
    const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');
    await processPurchases();
    console.log(JSON.stringify(messages));"""
    msg,=json.loads(run_node(telegram_script))
    assert msg["chat"]==owner_tg and "Покупка курса" in msg["text"] and web+"/author/support/"+order in msg["text"]
    assert json.loads(run_node(telegram_script))==[]
    # The worker just activated the purchase. Confirm only a fresh preview.
    expect(409,"support",grant,owner)
    grant["token"]=support(**request)["token"]
    with ThreadPoolExecutor(2) as pool:
        a,b=pool.map(lambda _:support(**grant),range(2))
    assert a==b
    single=dict(basis=a["issued"][0]["basis"])
    revoke=dict(action="revoke",id=order,**single)
    assert support(**revoke)==support(**revoke)==single
    page=support(**read)
    assert page["order"]["paid"] and len(page["payments"])==1
    assert {b["manual"]: [r["active"] for r in b["rights"]] for b in page["student"]["bases"]}=={True:[False,False],False:[True,True]}
    key=str(uuid4())
    assert support("remind",id=order,idempotencyKey=key)==support("remind",id=order,idempotencyKey=key)=={"state":"delivered"}
    mailbox=status["mailboxUrl"]+"/api/v1/"
    mails=json.load(urlopen(mailbox+"messages"))["messages"]
    matching=[m for m in mails if m["Subject"]=="Подключи Telegram в кабинете" and any(p["Address"]==buyer_email for p in m["To"])]
    assert len(matching)==1 and web+"/account#connect-telegram" in json.load(urlopen(mailbox+"message/"+matching[0]["ID"]))["Text"]
    future=dict(request,startsAt="2099-01-01T00:00:00.000Z",days=7,reason="Будущий доступ")
    planned=support(**dict(future,action="applyGrant",token=support(**future)["token"],idempotencyKey=str(uuid4())))["issued"][0]
    sign_in(browser_args, web, owner)
    browser("open",web+"/author/support/"+order)
    browser("wait","--text","Напомнить по почте")
    capture("AdminStudents", "#student h2", buyer_email)
    capture("AdminSales", "#finance h2", "Заказ")
    assert "Запланировано" in browser("get","text","#basis")
    assert json.loads(browser("eval","!document.querySelector('#basis [data-grant]')","--json"))["data"]["result"]
    options=browser("get","text","#grant [name=offer]")
    assert product in options and duplicate in options and "Другая версия" in options
    browser("select","#grant [name=offer]",product)
    browser("fill",'#grant [name=reason]',"Награда за рисунок")
    browser("fill",'#grant [name=days]',"14")
    browser("click",'#grant button')
    browser("wait","--text","Подтвердить выдачу")
    selected_preview=browser("get","text","#grant [data-preview]")
    assert buyer_email in selected_preview and product in selected_preview and duplicate not in selected_preview
    assert "Группа рисунка" in selected_preview
    assert "Запланировано с" in browser("get","text","#grant [data-preview]")
    support("revoke",accountId=planned["accountId"],basis=planned["basis"])
    browser("click",'#grant button')
    browser("wait","--text","Проверь условия ещё раз.")
    browser("click",'#grant button')
    browser("wait","--text","Подтвердить выдачу")
    assert all(b["revoked"] for b in support(**read)["student"]["bases"] if b["manual"])
    browser("click",'#grant button')
    browser("wait","#basis details summary")
    active_manual=[b for b in support(**read)["student"]["bases"] if b["manual"] and not b["revoked"]]
    assert len(active_manual)==1
    old_end = active_manual[0]["rights"][0]["expires"]
    browser("click","#basis details summary")
    browser("fill","#basis [name=reason]","Дополнительная неделя")
    browser("fill","#basis [name=days]","7")
    browser("click","#basis [data-grant] button")
    browser("wait","--text","Подтвердить выдачу")
    browser("click","#basis [data-grant] button")
    browser("wait","--text","Продление выдачи")
    current=next(b for b in support(**read)["student"]["bases"] if b["id"]==active_manual[0]["id"])
    assert current["rights"][0]["expires"]!=old_end
    browser("check",'[data-student-action="revoke"] input[type=checkbox]')
    browser("click",'[data-student-action="revoke"] button')
    browser("wait","--fn","!document.querySelector('[data-student-action=revoke]')")
    remaining=support(**read)["student"]["bases"]
    assert all(b["revoked"] for b in remaining if b["manual"])
    assert [r["active"] for b in remaining if not b["manual"] for r in b["rights"]] == [True, True]
    second_email, second = account()
    second_id = expect(200, "account", session=second)[1]["accountId"]
    with TemporaryDirectory() as upload_dir:
        recipients=Path(upload_dir)/"students.csv"
        recipients.write_text(buyer_email+"\n"+second_email+"\n")
        browser("select","#grant [name=offer]",product)
        browser("select","#grant [name=mode]","file")
        browser("upload","#grant [name=file]",str(recipients))
        browser("fill","#grant [name=reason]","Участники выставки")
        browser("click","#grant button")
        browser("wait","--text","Подтвердить выдачу")
        assert second_email in browser("get","text","#grant [data-preview]")
        capture("GrantPreview", "#grant [data-preview] .rtt", second_email + " · " + second_id)
        assert json.loads(browser("eval","[...document.querySelectorAll('#grant [data-preview] .rtt')].every(e=>e.scrollWidth<=e.clientWidth)","--json"))["data"]["result"]
        browser("click","#grant button")
        browser("wait","--text","Выдач выполнено · 2")
        assert len([b for b in support(**read)["student"]["bases"] if b["manual"] and not b["revoked"]])==1
    browser("open",web+"/author/support/orders")
    browser("wait","#support-orders .tr")
    capture("AdminOverview", f'#support-orders a[href="/author/support/{order}"] .badge', "Доступ выдан")
    browser("open",web+"/author/settings")
    browser("wait","--text","Личные сообщения о продажах")
    browser("wait","--fn","!document.querySelector('#owner-notices button').disabled")
    capture("AdminSettings", "#notice-settings .rtt", "Новые покупки")
    browser("uncheck",'#owner-notices [name=renewals]')
    browser("click",'#owner-notices button')
    browser("wait","--text","Настройки сохранены.")
    assert support("preferences")=={"sales":True,"renewals":False}
    support("preferences",update={"sales":True,"renewals":True})
    with TemporaryDirectory() as directory:
        import subprocess
        env={**os.environ,"XDG_CONFIG_HOME":directory}
        fingerprint=subprocess.check_output(["./author-mcp","setup",status["project"]],env=env,text=True).strip()
        expect(200,"delegation/connect",{"fingerprint":fingerprint},owner)
        replies=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],env=env,text=True,
          input="".join(json.dumps(c)+"\n" for c in [read,grant,revoke]),timeout=60)
        card,replayed,revoked=[json.loads(line)["structuredContent"] for line in replies.splitlines()]
        assert card==support(**read) and replayed==a and revoked==single
        def delegated(command):
            response=subprocess.check_output(["node","dist/tests/mcp-sdk-client.js"],env=env,text=True,
                input=json.dumps(command)+"\n",timeout=60)
            return json.loads(response)["structuredContent"]
        batch=dict(action="previewGrant",offer=product,recipients=dict(list=[buyer_email,second_email]),
                   startsAt="2026-03-01T10:00:00.000Z",days=None,reason="Проверка повтора")
        planned=delegated(batch)
        assert planned==support(**batch)
        confirmed=dict(batch,action="applyGrant",token=planned["token"],idempotencyKey=str(uuid4()))
        assert delegated(confirmed)==support(**confirmed)
        expect(200,"delegation/revoke",{},owner)
    link(buyer_email,buyer_tg)
    club=offer("Клуб рисунка",[dict(id="00000000-0000-4000-8000-000000000040",kind="club",title="Клуб",days=None,months=6)])
    for number in range(3):
        if number == 2:
            support("preferences", update={"sales": True, "renewals": False})
        purchase(club)
        messages=json.loads(run_node(telegram_script))
        if number==2:
            assert messages==[]
        else:
            assert len(messages)==1 and messages[0]["student"]==buyer_tg
            assert ("Покупка клуба" if number==0 else "Продление клуба") in messages[0]["text"]
    # Keep the club targets of the synthetic profile alongside the course group.
    config=json.loads(profile.get("COMMUNITY_SETTINGS","{}").strip("'"))
    targets=config.setdefault("targets",[])
    targets.append(dict(id=group,scope="course",kind="group",title="Группа рисунка",chat="-10012345"))
    expected=[dict(id=t["id"],title=t["title"],state="outside")
              for t in targets if t["scope"]=="club" or t["id"]==group]
    group_result=run_node("""
      const [session,id,group]=process.argv.slice(2);
      const messages=[];
      let membership='outside';
      let outcome='delivered';
      const original=globalThis.fetch;
      globalThis.fetch=async(url,options)=>{
        if(String(url)==='http://telegram:8081/community')return Response.json({state:membership});
        if(String(url)==='http://telegram:8081/funnel-delivery'){
          messages.push(JSON.parse(options.body).delivery);
          return new Response(JSON.stringify(outcome),{headers:{'X-Telegram-Dispatch':'started'}});
        }
        return original(url,options);
      };
      const {handleSupport}=await import('./dist/apps/server/modules/commerce/index.js');
      const call=async command=> (await handleSupport(new Request('http://api/api/v1/support',{
        method:'POST',headers:{cookie:session,'content-type':'application/json'},body:JSON.stringify(command)
      }))).json();
      const request={action:'remind',id,group,idempotencyKey:crypto.randomUUID()};
      const outside=(await call({action:'read',id})).student.groups;
      const [first,replay]=await Promise.all([call(request),call(request)]);
      membership='member';
      const skip=await call({...request,idempotencyKey:crypto.randomUUID()});
      membership='outside'; outcome='rejected';
      const rejected=await call({...request,idempotencyKey:crypto.randomUUID()});
      console.log(JSON.stringify({outside,first,replay,skip,rejected,messages}));
      """,owner,order,group,env=("-e","COMMUNITY_SETTINGS="+json.dumps(config)))
    result=json.loads(group_result)
    assert sorted(result["outside"],key=lambda t:t["id"])==sorted(expected,key=lambda t:t["id"])
    assert result["first"]==result["replay"]=={"state":"delivered"} and result["skip"]=={"state":"skipped"}
    assert result["rejected"]=={"state":"rejected"} and len(result["messages"])==2 and result["messages"][0]["chat"]==buyer_tg and "/communities/"+group in result["messages"][0]["text"]
    assert support("remind",id=order,idempotencyKey=str(uuid4()))=={"state":"skipped"}
    incident,=json.loads(run_node(telegram_script))
    assert incident["chat"]==owner_tg and "Не удалось доставить напоминание" in incident["text"]
    # This course is available only through club membership.
    selected=expect(200,"courses",dict(action="create", title="Композиция"),owner)[1]["id"]
    expect(200,"courses",dict(action="addLesson",courseId=selected,version=1,title="Точка",text="Линия",publish=True),owner)
    expect(200,"courses",dict(action="publishProgramme",courseId=selected,version=2),owner)
    expect(200,"courses/club",dict(action="include",kind="course",id=selected),owner)
    standalone=offer("Композиция",[dict(id=selected,kind="course",title="Композиция",days=None)])
    browser("open",web+"/author/support/"+order)
    browser("wait","--fn","document.querySelector('#grant [name=offer]')?.options.length > 1")
    browser("select","#grant [name=offer]",standalone)
    browser("fill","#grant [name=reason]","Отдельное право")
    browser("click","#grant button")
    browser("wait","--text","Подтвердить выдачу")
    preview=browser("get","text","#grant [data-preview]")
    assert "через клуб" in preview and "Действующего доступа нет" not in preview
    capture("ClubGrantPreview", "#grant [data-preview] .rts", "Курс доступен через клуб")
    print("PASS",revision,"owner sale/renewal, preferences, private cards, independent basis and replay, Telegram controlled, Mailpit, MCP, phone and desktop")
finally:
    try:
        browser("close")
    finally:
        output(*role,"revoke",data=owner_email)

report_passed(
    68, "course-support.json",
    [
        "Два подтверждения дали одну продажу. Автор получил управляемое уведомление с переходом к заказу.",
        "Карточка, ручная выдача, повтор и отзыв проверены в кабинете и через MCP. У покупки сохранились оба права.",
        "Проверены массовая выдача, выбор тарифа, срок и уведомления. Письма и Telegram остались на тестовом стенде.",
    ],
    channel="browser",
)
