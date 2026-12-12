"""Controlled offsite transport and real PostgreSQL recovery of a synthetic purchase."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
from urllib.request import Request, urlopen
from urllib.error import HTTPError

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
from reliability import Watch,transport
from cabinet_fixture import account,expect,output,revision,sql,status,web
from support_bank_fixture import checkout,notify,setup

assert status["project"].startswith("lp-") and os.environ["TEST_LIGHT_STAND"]=="1"
container=status["project"]+"-api-1"
email,author=account()
_,buyer=account()
output("docker","exec","-i",container,"node","dist/apps/server/author.js","grant",data=email)

def command(route,action,**fields):
    return expect(200,route,dict(action=action,**fields),author)[1]

material=command("materials","create",title="Практика света")["id"]
asset=command("materials","upload",materialId=material,mime="application/octet-stream",
              data=base64.b64encode(b"Workbook 112").decode())["assetId"]
command("materials","append",materialId=material,body=dict(kind="file",text="Тетрадь",assetId=asset))
course=command("courses","create",title="Курс света")["id"]
setup()
order=checkout(author,buyer,course,36000)
assert notify(order)==(200,"OK")
output("docker","exec",container,"node","--input-type=module","-e",
       "const {processPurchases}=await import('./dist/apps/server/modules/commerce/index.js');await processPurchases();process.exit(0)")
assert sql("""SELECT count(*) FROM commerce_purchases u JOIN commerce_attempts a ON a.order_id=u.order_id
              JOIN commerce_payments p ON p.attempt_id=a.id JOIN access_purchase_rights r ON r.purchase_id=u.order_id
              WHERE u.order_id=:'id' AND issued AND p.amount=36000 AND r.revoked_at IS NULL""",id=order["order"])=="1"

expect(401,"diagnostics")
expect(403,"diagnostics",session=buyer)
token=secrets.token_urlsafe(32)
expect(200,"delegation/connect",dict(fingerprint=hashlib.sha256(token.encode()).hexdigest()),author)
with tempfile.TemporaryDirectory() as scratch:
    root=Path(scratch)
    originals=root/"originals"
    originals.mkdir()
    (originals/"practice.txt").write_text("Синтетический исходник")
    source=root/"source"
    source.write_text('#!/bin/sh\nexec python3 tools/reliability_source.py "$@"\n')
    source.chmod(0o700)
    vault=root/"vault"
    vault.mkdir(mode=0o700)
    os.environ.update(RELIABILITY_SOURCE=str(source),RELIABILITY_PROJECT=status["project"],
                      RELIABILITY_ORIGINALS=str(originals),RELIABILITY_AUTHOR_BOT_ID="43")
    watch=Watch(vault,transport(Path("tools/reliability_adapter.py").resolve()),"b"*64)
    record=watch.capture()
    drill=watch.drill()
    assert drill["restoredRecord"]==record["recordedAt"] and drill["lossSeconds"]<=900
    report=watch.monitor(lambda _:True)
    with urlopen(Request(web+"/api/v1/diagnostics",headers={"Authorization":"Bearer "+token})) as response:
        result=json.load(response)
    assert result==expect(200,"diagnostics",session=author)[1]
    assert result["state"]=="current" and result["report"]==report
    with urlopen(Request(web+"/author/diagnostics",headers={"Cookie":author})) as response:
        page=response.read().decode()
        assert "Восстановленная запись" in page and revision[:12] in page
    expect(200,"delegation/revoke",{},author)
    try:
        urlopen(Request(web+"/api/v1/diagnostics",headers={"Authorization":"Bearer "+token}))
        raise AssertionError("Revoked access")
    except HTTPError as denied:
        assert denied.code==401
    print(json.dumps(dict(revision=revision,provider="controlled",report=report,amount=36000,
                          payments=1,rights=1,attachment=True,original=True,revoked=True)))
