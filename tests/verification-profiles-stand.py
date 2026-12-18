"""Check the real HTTPS release or the task's owned local stand with isolated profiles."""
from http.client import HTTPConnection, HTTPSConnection
from http.cookies import SimpleCookie
from urllib.parse import urlsplit
from uuid import uuid4
import argparse
import base64
import hashlib
import secrets
import json
import re
import ssl
import subprocess

def inspect_profiles(status, draft_probe=None, browser=None):
    origin = status["url"]
    url = urlsplit(origin)
    assert url.hostname == "127.0.0.1" and status["owned"] and status["mailMode"] == "local"
    project = status["project"]
    container = project+"-api-1"
    def command(*args, data=None):
        return subprocess.check_output(args, input=data, text=True).strip()
    def sql(statement):
        return command("docker","exec","-i",project+"-postgres-1","psql","-d","platform","-U","platform","-XAtq","-v","ON_ERROR_STOP=1",data=statement)
    def request(path, cookie="", data=None, method=None, token=None, operation=None):
        conn = (HTTPSConnection(url.hostname,url.port,context=ssl.create_default_context(cafile=status["certificate"]),timeout=70)
                if url.scheme=="https" else HTTPConnection(url.hostname,url.port,timeout=70))
        try:
            headers = {"Cookie":cookie,"Origin":origin,"Content-Type":"application/json"}
            if operation: headers["Idempotency-Key"]=operation
            if token:
                headers["Authorization"]="Bearer "+token
            conn.request(method or ("GET" if data is None else "POST"),path,json.dumps(data) if data is not None else None,headers)
            res = conn.getresponse()
            jar = SimpleCookie()
            for name,value in res.getheaders():
                if name.lower()=="set-cookie": jar.load(value)
            return res.status,res.read().decode(),"; ".join(k+"="+v.value for k,v in jar.items())
        finally:
            conn.close()
    def login(email):
        assert request("/api/v1/auth/request-code",data={"email":email})[0]==200
        code = command("docker","exec","-i",container,"node","--input-type=module","-",email,data="""
const email=process.argv[2]; const url='http://mailpit:8025/api/v1/';
for(let n=0;n<40;n++){
 const box=await(await fetch(url+'messages')).json(), mail=box.messages.find(m=>m.To.some(to=>to.Address===email));
 if(mail){const {Text}=await(await fetch(url+'message/'+mail.ID)).json();console.log(Text.match(/\\b\\d{6}\\b/)[0]);break;}
 await new Promise(resolve=>setTimeout(resolve,150));
}""")
        result,_,cookie=request("/api/v1/auth/sign-in",data={"email":email,"code":code})
        assert result==200 and cookie
        return cookie
    email=draft_probe["email"] if draft_probe else "profile-owner-"+uuid4().hex+"@example.test"
    owner=login(email)
    learner=login("profile-learner-"+uuid4().hex+"@example.test")
    role=["docker","exec","-i",container,"node","dist/apps/server/author.js"]
    reopening = bool(draft_probe)
    if not reopening:
        command(*role,"grant",data=email)
    menu="/author/profiles"
    def array(path,jar):
        code,body,_=request(path,jar)
        assert code==200,(path,code,body[:150])
        return json.loads(body)
    def enter(key):
        code,body,choice=request(menu+"/"+key,owner,method="POST")
        assert code==303 and choice=="platform_profile="+key,(key,code,body[:150])
        return owner+"; "+choice
    try:
        if draft_probe is not None:
            def material(action, **fields):
                code, payload, _ = request("/api/v1/materials", owner, dict(action=action, **fields))
                assert code == 200, (action, code)
                return json.loads(payload)
            title, content = "Проба сохранения", "Synthetic workbook 111"
            if not draft_probe:
                mid = material("create", title=title)["id"]
                asset = material("upload", materialId=mid, mime="application/octet-stream",
                                 data=base64.b64encode(content.encode()).decode())["assetId"]
                material("append", materialId=mid, body=dict(kind="file", text="workbook.txt", assetId=asset))
                draft_probe.update(mid=mid, asset=asset, email=email)
            mid, asset = draft_probe["mid"], draft_probe["asset"]
            draft = material("read", materialId=mid)["draft"]
            assert draft["title"] == title and draft["blocks"][0]["body"]["assetId"] == asset
            path = f"/api/v1/materials/{mid}/assets/{asset}"
            code, page, _ = request("/author/materials/" + mid, owner)
            assert code == 200 and path in page and "workbook.txt" in page
            assert request(path, owner)[:2] == (200, content)
            assert request(path, learner)[0] == 403
            return
        assert request(menu,learner)[0]==403 and request(menu)[0]==401
        assert request(menu+"/buyer",learner,method="POST")[0]==403
        assert request(menu+"/"+array("/api/v1/account",learner)["accountId"],owner,method="POST")[0]==404
        assert request("/",learner+"; platform_profile=buyer")[0]==403
        assert 'href="'+menu+'"' in request("/author/settings",owner)[1]
        assert request(menu,owner)[0]==200
        already_prepared = sql("SELECT prepared FROM stand.profile_space")=="t"
        if url.scheme=="https" and not already_prepared:
            code,body,cookie=request(menu+"/buyer",owner,method="POST")
            assert code==503 and not cookie
            assert 'href="'+menu+'"' in body
        command("docker","exec",container,"node","--throw-deprecation","tools/scenarios/prepare-profiles.mjs")
        baseline = sql("""SELECT (SELECT count(*) FROM commerce_orders),(SELECT count(*) FROM commerce_attempts),
            (SELECT count(*) FROM commerce_purchases),(SELECT count(*) FROM activity.event),(SELECT count(*) FROM identity."user")""")
        guest=enter("guest")
        assert request("/api/v1/account",guest)[0]==401
        home=request("/",guest)[1]
        assert "Вернуться в кабинет владельца" in home
        public_link=re.search(r'href="(/lessons/[0-9a-f-]{36})">Открытый урок',home)[1]
        assert "Утренний свет" in request(public_link,guest)[1]
        recipient=enter("recipient")
        received=array("/api/v1/courses/knowledge?filter=received",recipient)["cards"]
        assert [x["title"] for x in received]==["Лист наблюдений"]
        assert request(received[0]["route"],recipient)[0]==200
        buyer=enter("buyer")
        orders=array("/api/v1/commerce/orders",buyer)
        assert len(orders)==1 and orders[0]["paid"] and orders[0]["issued"]
        library=array("/api/v1/courses/library",buyer)
        course=library["courses"][0]["id"]
        programme=array("/api/v1/courses/"+course+"?published=1",buyer)
        private=next(m for m in programme["materials"] if m["title"]=="Вечерний свет")
        route="/courses/"+course+"/lessons/"+private["id"]
        assert request(route,buyer)[0]==200
        for jar in [guest,recipient]:
            assert request("/api/v1"+route,jar)[0] in (401,403,404)
        assert request("/api/v1"+route+"/progress",buyer,{"completed":True})[0]==200
        for path in ["/api/v1/auth/request-code","/api/v1/commerce/orders","/api/v1/commerce/attempts","/api/v1/community/club","/api/v1/auth/telegram/begin"]:
            assert request(path,buyer,{})[0]==403
        member=enter("member")
        assert array("/api/v1/courses/club",member)["expires"]
        assert "Наблюдение за светом" in request("/club",member)[1]
        again=enter("buyer")
        assert 'data-completed="true"' in request(route,again)[1]
        assert request(menu+"/exit",again,method="POST")[2]=="platform_profile="
        assert array("/api/v1/account",owner)["email"]==email
        assert request("/api/v1/author",owner)[0]==200
        assert baseline==sql("""SELECT (SELECT count(*) FROM commerce_orders),(SELECT count(*) FROM commerce_attempts),
            (SELECT count(*) FROM commerce_purchases),(SELECT count(*) FROM activity.event),(SELECT count(*) FROM identity."user")""")
        def original(action,**fields):
            code,payload,_=request("/api/v1/materials",owner,dict(action=action,**fields))
            assert code==200
            return json.loads(payload)
        material_id=original("create",title="До проверки членства")["id"]
        asset_id=original("upload",materialId=material_id,mime="application/octet-stream",
                          data=base64.b64encode(b"Unchanged").decode())["assetId"]
        original("append",materialId=material_id,body=dict(kind="file",text="check.txt",assetId=asset_id))
        asset_path=f"/api/v1/materials/{material_id}/assets/{asset_id}"
        assert request(asset_path,owner)[:2]==(200,"Unchanged")
        second=login(email)
        assert second!=owner
        trial_api="/api/v1/author/simulation/"
        assert request(trial_api+"member/open",learner,method="POST")[0]==403
        assert request(trial_api+"member/open",method="POST")[0]==401
        def event(profile,action,auth=owner):
            operation=None if action=="open" else event(profile,"open",auth)["operation"]
            code,body,_=request(trial_api+profile+"/"+action,auth,method="POST",operation=operation)
            assert code==200,(profile,action,code,body[:120])
            return json.loads(body)
        def trial(profile,auth=owner):
            code,_,cookie=request(menu+"/trial/"+profile+"/open",auth,method="POST")
            assert code==303 and cookie=="platform_profile=trial-"+profile,(profile,code)
            return auth+"; "+cookie
        def snapshot():
            mail=command("docker","exec",container,"node","--input-type=module","-e",
                "console.log((await (await fetch('http://mailpit:8025/api/v1/messages')).json()).total)")
            return mail,sql("""SELECT (SELECT md5(string_agg(to_jsonb(d)::text,',' ORDER BY id)) FROM materials_drafts d),
                (SELECT md5(string_agg(to_jsonb(p)::text,',' ORDER BY external_id)) FROM commerce_payments p),
                (SELECT md5(string_agg(to_jsonb(p)::text,',' ORDER BY purchase_id)) FROM access_purchase_rights p),
                (SELECT md5(string_agg(to_jsonb(s)::text,',' ORDER BY id)) FROM commerce_support_messages s),
                (SELECT md5(string_agg(to_jsonb(p)::text,',' ORDER BY order_id)) FROM commerce_purchases p)""")
        main_before=snapshot()
        def trialdb():
            return sql("SELECT 'scenario_'||replace(id::text,'-','') FROM stand.trial_run")
        def observe(query):
            db=trialdb()
            assert re.fullmatch("scenario_[0-9a-f]{32}",db),db
            return command("docker","exec","-i",project+"-postgres-1","psql","-d",db,"-U","platform","-XAtq","-v","ON_ERROR_STOP=1",data=query)
        def agreement_times(jar, count, moment, recurring=False):
            orders=array("/api/v1/commerce/orders",jar)
            assert len(orders)==count
            history=[array("/api/v1/commerce/orders/"+o["id"]+"/club-agreement",jar)
                     for o in orders]
            for proof in history:
                assert proof["shownAt"]<=proof["actedAt"]<=proof["paidAt"], "inconsistent agreement time"
            assert len({a["paidAt"] for a in history})==count
            if not recurring:
                assert max(a["actedAt"] for a in history)==moment
                assert max(a["paidAt"] for a in history)==moment
            else:
                # February clipping can put the last renewal before the year boundary.
                assert max(a["paidAt"] for a in history)<=moment
                assert len({a["presentation"]["id"] for a in history})==1
        period=trial("member")
        start=event("member","open")
        assert start["active"] and start["payment"]=="paid" and start["amount"]==6000
        agreement_times(period,1,start["now"])
        def check_home(jar):
            code,body,_=request("/",jar)
            assert code==200 and "Через год" in body, (code,body[:120])
            assert 'class="errcard"' not in body, re.findall(r"Не удалось загрузить [^<]+",body)
        check_home(period)
        assert event("member","month")["active"]
        assert event("member","discount")["amount"]==12000
        expired=event("member","boundary")
        assert expired["now"]==start["expires"] and not expired["active"]
        assert not array("/api/v1/courses/club",period)["expires"]
        assert event("member","pending")["payment"]=="pending"
        assert request(trial_api+"member/pay",owner,method="POST",operation=event("member","open")["operation"])[0]==409
        renewed=event("member","confirm")
        assert renewed["active"]
        agreement_times(period,2,renewed["now"])
        assert observe("SELECT string_agg(amount::text,',' ORDER BY amount) FROM commerce_payments")=="6000,12000"
        assert event("member","refund")["payment"]=="refunded"
        assert observe("SELECT count(*) FROM commerce_refunds WHERE status='confirmed'")=="1"
        assert observe("SELECT count(*) FROM access_purchase_rights WHERE revoked_at IS NOT NULL")=="1"
        assert not array("/api/v1/courses/club",period)["expires"]
        event("member","finish")
        assert not trialdb()
        subscriber=trial("subscriber")
        def subscription():
            return array("/api/v1/commerce/subscription",subscriber)
        first=event("subscriber","open")
        assert subscription()["state"]=="active" and subscription()["next_due"]==first["expires"]
        assert first["active"] and first["remaining"]==1 and first["amount"]==6000
        agreement_times(subscriber,1,first["now"])
        last=event("subscriber","discount")
        assert last["remaining"]==0 and last["amount"]==12000 and last["now"]==first["expires"]
        assert last["active"] and last["charges"]==1
        assert subscription()["amount"]==12000 and subscription()["discounted_remaining"]==0
        pending=event("subscriber","pending")
        assert not pending["active"] and pending["payment"]=="pending" and pending["charges"]==2
        assert subscription()["reconciling"]
        paid=event("subscriber","confirm")
        assert paid["active"] and paid["charges"]==2
        def cycle(moment):
            agreement_times(subscriber,3,moment,recurring=True)
            orders=array("/api/v1/commerce/orders",subscriber)
            assert len(orders)==3 and all(o["paid"] and o["issued"] for o in orders)
            assert observe("SELECT string_agg(amount::text,',' ORDER BY confirmed_at) FROM commerce_payments")=="6000,6000,12000"
            assert observe("SELECT count(*) FROM commerce_club_renewals WHERE stage='closed'")=="2"
            assert observe("SELECT count(*) FROM commerce_purchases WHERE issued")=="3"
            assert observe("""SELECT count(*) FROM commerce_club_agreements a
                JOIN commerce_club_presentations p ON p.id=a.presentation_id
                WHERE p.edition=1 AND p.shown_at IS NOT NULL AND a.action='accept' AND a.consent IS NOT NULL""")=="1"
        cycle(paid["now"])
        assert event("subscriber","cancel")["active"]
        assert subscription()["state"]=="cancelled"
        assert not event("subscriber","boundary")["active"]
        assert event("subscriber","reset")["remaining"]==1
        year=event("subscriber","year")
        assert year["charges"]==2
        cycle(year["now"])
        declined=event("subscriber","decline")
        assert declined["payment"]=="failed" and not declined["active"]
        assert subscription()["state"]=="declined"
        event("subscriber","finish")
        for profile in ["guest","registered","recipient","buyer","lifetime","former","multiple","declined"]:
            view=trial(profile)
            if profile=="guest":
                assert request("/api/v1/account",view)[0]==401
            elif profile=="recipient":
                assert len(array("/api/v1/courses/knowledge?filter=received",view)["cards"])==1
            elif profile=="lifetime":
                assert event(profile,"year")["active"] and event(profile,"month")["active"]
                assert array("/api/v1/courses/club",view)["lifetime"]
                assert "Бессрочный доступ" in request("/club",view)[1]
                assert observe("SELECT count(*) FROM commerce_orders")=="0"
                assert observe("SELECT count(*) FROM access_purchase_rights WHERE kind='club' AND expires_at IS NULL")=="1"
            elif profile=="former":
                assert not array("/api/v1/courses/club",view)["expires"]
                assert array("/api/v1/courses/club",view)["previous"]
            elif profile=="registered":
                assert not array("/api/v1/commerce/orders",view)
                assert event(profile,"decline")["payment"]=="failed"
                operation=event(profile,"open")["operation"]
                def replay():
                    code,payload,_=request(trial_api+profile+"/pay",owner,method="POST",operation=operation)
                    assert code==200
                    return json.loads(payload)
                first_result=replay()
                assert first_result["active"] and replay()==first_result
                assert request(trial_api+profile+"/refund",owner,method="POST",operation=operation)[0]==409
                assert observe("SELECT count(*) FROM commerce_payments")=="1"
                assert observe("SELECT count(*) FROM commerce_orders")=="2"
            elif profile=="declined":
                assert array("/api/v1/commerce/orders",view)[0]["state"]=="failed"
                assert observe("SELECT count(*) FROM commerce_payments")=="0"
            else:
                if profile=="multiple":
                    assert event(profile,"open")["active"]
                    assert not event(profile,"year")["active"]
                assert len(array("/api/v1/courses/library",view)["courses"])==1
            event(profile,"finish")
        first=trial("buyer")
        peer=trial("buyer",second)
        check_home(first)
        check_home(peer)
        def private_path(jar):
            course=array("/api/v1/courses/library",jar)["courses"][0]["id"]
            lessons=array("/api/v1/courses/"+course+"?published=1",jar)["materials"]
            closed=next(m["id"] for m in lessons if m["title"]=="Вечерний свет")
            return "/courses/"+course+"/lessons/"+closed
        own_route=private_path(first)
        peer_route=private_path(peer)
        assert own_route!=peer_route
        assert request("/api/v1"+peer_route+"/progress",peer,{"completed":True})[0]==200
        other_orders=array("/api/v1/commerce/orders",peer)
        other_time=event("buyer","open",second)
        event("buyer","year")
        event("buyer","reset")
        assert private_path(first)!=own_route
        assert event("buyer","open",second)==other_time
        assert array("/api/v1/commerce/orders",peer)==other_orders
        assert 'data-completed="true"' in request(peer_route,peer)[1]
        event("buyer","finish")
        event("buyer","finish",second)
        assert not trialdb()
        assert request(asset_path,owner)[:2]==(200,"Unchanged")
        report_api="/api/v1/author/checks"
        token=secrets.token_urlsafe(32)
        assert request("/api/v1/delegation/connect",owner,dict(fingerprint=hashlib.sha256(token.encode()).hexdigest()))[0]==200
        delegated=trial_api+"member/"
        opened=json.loads(request(delegated+"open",method="POST",token=token)[1])
        assert opened["active"]
        expired=json.loads(request(delegated+"year",method="POST",token=token,operation=opened["operation"])[1])
        assert not expired["active"]
        assert request(delegated+"finish",method="POST",token=token,operation=expired["operation"])[0]==200
        assert request(report_api,token=token)[0]==200
        rejected=dict(command=str(uuid4()),issue=113,revision=status["revision"],result="failed",provider="controlled",
                      channel="owner",reference="blocked.json",expected="Отказ делегату",actual="Проба отказа",
                      problems="Контрольный запрос",next="Сверить отказ")
        before=array(report_api,owner)
        assert request(report_api,data=rejected,token=token)[0]==403
        for invalid in [dict(rejected,channel="external"),dict(rejected,channel="automatic",issue=999999)]:
            assert request(report_api,data=invalid,token=token)[0]==400
            code=command("docker","exec","-i",container,"node","--input-type=module","-e","""
              import {readFileSync} from "node:fs";
              const {token,invalid}=JSON.parse(readFileSync(0,"utf8"));
              const reply=await fetch("http://127.0.0.1:8080/api/v1/author/checks",{
                method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},
                body:JSON.stringify(invalid)
              });
              console.log(reply.status)
            """,data=json.dumps(dict(token=token,invalid=invalid)))
            assert code=="400"
        assert array(report_api,owner)==before
        assert request("/api/v1/delegation/revoke",owner,{})[0]==200
        assert request(delegated+"open",method="POST",token=token)[0]==401
        assert request(report_api,token=token)[0]==401
        assert snapshot()==main_before
        report=dict(command=str(uuid4()),issue=113,revision=status["revision"],result="passed",provider="controlled",
                    expected="Платёж за год даёт доступ до годовщины, возврат снимает только его право.",
                    problems="Банк и почта управляемые.",next="Проверить внешний сервис отдельно.",
                    channel="automatic",reference="profiles.json",actual="Проверены 10 профилей и подписка, граница года, задержка, отказ и возврат. Отправки и списания имитировались.")
        assert request(report_api,learner,report)[0]==403
        assert request(report_api,owner,dict(report,revision="0"*40))[0]==409
        assert request(report_api,owner,report)[0]==200
        saved=array(report_api,owner)
        assert saved[-1]["actual"]==report["actual"] and saved[-1]["command"]==report["command"]
        assert request(report_api,owner,report)[0]==200
        assert array(report_api,owner)==saved
        assert request(report_api,owner,dict(report,result="failed"))[0]==409
        assert array(report_api,owner)==saved
        retry=dict(report,command=str(uuid4()))
        assert request(report_api,owner,retry)[0]==200
        assert len(array(report_api,owner))==len(saved)+1
        browser_profiles = {}
        if browser:
            from trial_browser import exercise
            browser_profiles = exercise(origin,owner,browser)
            observation=dict(report,command=str(uuid4()),channel="browser",reference="annual-390.webm",
                             actual="Десять профилей и годовой цикл через кабинет на ширине 390 и 1366 пикселей. Банк управляемый.")
            assert request(report_api,owner,observation)[0]==200
            assert observation["actual"] in request("/author/verification",owner)[1]
        assert snapshot()==main_before
        assert 'data-completed="true"' in request(route,again)[1]
        return {"revision":status["revision"],"browserWidths":list(browser_profiles),
                "browserProfiles":browser_profiles,
                "isolatedReset":True,"assetUnchanged":True,"mailUnchanged":True,"revokedDelegationDenied":True,
                "payments":[6000,12000],"refunds":1,"revokedRights":1,"lifetimeMonthsObserved":13,"trialRoles":10,"subscription":[6000,6000,12000],"yearCycle":True,"roles":4,"scheme":url.scheme,"guestPublicLesson":True,"standaloneGrant":True,"courseProgressPreserved":True,"clubAccess":True,"mainSalesAndEventsUnchanged":True,"ownerSessionPreserved":True}
    finally:
        if draft_probe is None or reopening:
            command(*role,"revoke",data=email)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--light",action="store_true")
    p.add_argument("--browser")
    args=p.parse_args()
    status=json.loads(subprocess.check_output(["./stand","status"]+(["--light"] if args.light else [])))
    assert status["revision"]==subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
    print(json.dumps(inspect_profiles(status,browser=args.browser)))
