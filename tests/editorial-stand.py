"""Rehearse #114 on a disposable light stand. No external originals or owner decisions."""
import asyncio
import base64
from datetime import datetime, timezone
from hashlib import sha256
from http.cookies import SimpleCookie
import json
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from cabinet_fixture import account, expect, output, revision, sql, status, web

if not __debug__ or not status["project"].startswith("lp-") or os.getenv("TEST_LIGHT_STAND") != "1":
    raise SystemExit("Use an isolated light stand and enable Python assertions")
assert expect(200, "stand")[1]["revision"] == revision

session = output("agent-browser", "session", "id", "--scope", "worktree", "--prefix", "editorial-114")
folder = Path(".evidence") / ("stand-" + revision) / ("editorial-" + uuid4().hex)
folder.mkdir(parents=True)


def browser(*args):
    return output("agent-browser", "--namespace", "kirill-agents", "--session", session, *args)


def fetch_bytes(path, cookie, code=200):
    try:
        response = urlopen(Request(web + path, headers={"Cookie": cookie} if cookie else {}), timeout=10)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == code, (path, response.status, code)
        return response.read()


def page(path, cookie, code=200):
    return fetch_bytes(path, cookie, code).decode()


def capture(name):
    browser("wait", "--fn", """document.fonts.status === 'loaded' &&
        !document.getAnimations().some(a => a.playState === 'running' &&
            a.effect?.getTiming().iterations !== Infinity)""")
    browser("screenshot", str((folder / f"{name}.png").resolve()))


def edit(block, text):
    # Each conflict variant has another form with the same block ID.
    form = f'#edit-{block["id"]} form.blockform'
    toggle = f'button[data-toggle="edit-{block["id"]}"]'
    # Reload restores the previous scroll position underneath the sticky toolbar.
    browser("scrollintoview", toggle)
    browser("click", toggle)
    assert browser("get", "attr", toggle, "aria-expanded") == "true"
    field = form + " textarea[name=text]"
    browser("scrollintoview", field)
    assert browser("get", "value", field) == block["body"]["text"]
    if block["alternatives"]:
        capture("current")
    browser("fill", field, text)
    browser("click", form + " button")
    browser("wait", "--fn", f"""document.querySelector('{form}').dataset.version !== '{block["version"]}'
        && document.querySelector('[data-edit-block="edit-{block["id"]}"]').textContent.includes({json.dumps(text)})""")


def place(mid, author, student):
    def course(action, **fields):
        return expect(200, "courses", dict(action=action, **fields), author)[1]

    uid = expect(200, "account", session=student)[1]["accountId"]
    placements = {}
    for title in ("Основы рисунка", "Пленэр"):
        created = course("create", title=title)
        cid = created["id"]
        saved = course("save", courseId=cid, version=created["version"],
                       entries=[{"id": str(uuid4()), "materialId": mid}])
        course("publishProgramme", courseId=cid, version=saved["version"])
        sql("INSERT INTO access_course_grants(account_id,course_id) VALUES (:'u',:'c')", u=uid, c=cid)
        placements["/courses/" + cid] = title
    return placements


async def rehearse(client, author, student):
    async def command(action, *, tool="material_draft", error=None, **fields):
        result = await client.call_tool(tool, {"command": dict(action=action, **fields)})
        assert result.isError == (error is not None), (action, result.content)
        if error:
            assert result.structuredContent["error"] == error, result.structuredContent
        return result.structuredContent

    source = {"title": "Свет и тень", "body": {"kind": "text", "style": "heading", "text": "Наметь горизонт"}}
    original = json.dumps(source, ensure_ascii=False, sort_keys=True).encode()
    (folder / "source.json").write_bytes(original)
    created = await command("create", title=source["title"])
    mid, route = created["id"], created["route"]
    preview = route + "?preview=1"
    await command("append", materialId=mid, body=source["body"])
    placements = place(mid, author, student)

    async def read():
        draft = await command("read", materialId=mid)
        via_api = expect(200, "materials", dict(action="read", materialId=mid), author)[1]
        for key in ("draft", "publication", "courses"):
            assert draft[key] == via_api[key], key
        assert {c["route"]: c["title"] for c in draft["courses"]} == placements
        return draft

    async def release(state, error=None):
        await command("publishLessons", tool="programme", error=error,
                      lessons=[{"materialId": mid, "version": state["publication"]["version"]}])

    initial = await read()
    block, = initial["draft"]["blocks"]
    assert block["body"] == source["body"] and initial["draft"]["title"] == source["title"]
    assert initial["publication"]["released"] is None
    await release(initial)
    expect(200, f"lessons/{mid}/progress", {"completed": True}, student)
    for course in placements:
        assert expect(200, course[1:], session=student)[1]["progress"]["done"] == 1
    for name, value in SimpleCookie(author).items():
        browser("cookies", "set", name, value.value, "--url", web, "--http-only")
    browser("set", "viewport", "1280", "577")
    browser("open", web + route)
    browser("record", "start", str((folder / "editor.webm").resolve()))
    for course, title in placements.items():
        assert browser("get", "text", f'.facts2 a[href="{course}"]') == title
    current, proposed, selected = "Уточни линию", "Добавь тени", "Уточни линию и добавь тени"
    edit(block, current)
    assert (await read())["draft"]["blocks"][0]["body"]["text"] == current
    alternative = {**source["body"], "text": proposed}
    await command("edit", materialId=mid, blockId=block["id"], version=block["version"],
                  body=alternative, error="block_conflict")
    conflicted = await read()
    conflict, = conflicted["draft"]["blocks"]
    assert conflict["alternatives"] == [alternative] and conflict["body"]["text"] == current
    await release(conflicted, error="edition_conflict")
    for course in placements:
        old = page(course + "/lessons/" + mid, student)
        assert source["body"]["text"] in old and current not in old and proposed not in old
    browser("reload")
    for label in ("Конфликт версий", current, proposed):
        browser("wait", "--text", label)
    browser("scrollintoview", f'[data-edit-block="edit-{block["id"]}"]')
    capture("conflict")
    edit(conflict, selected)
    raw = b"Synthetic sketch"
    asset = await command("upload", materialId=mid, mime="application/octet-stream",
                          data=base64.b64encode(raw).decode())
    await command("append", materialId=mid, body={"kind": "file", "text": "sketch.txt", "assetId": asset["assetId"]})
    final = await read()
    resolved = final["draft"]["blocks"][0]
    assert not resolved["alternatives"] and resolved["body"]["text"] == selected
    browser("open", web + preview)
    browser("wait", "--text", selected)
    browser("wait", "--text", "sketch.txt")
    capture("preview")
    browser("record", "stop")
    assert (folder / "editor.webm").stat().st_size > 0
    download = f'/api/v1/materials/{mid}/assets/{asset["assetId"]}'
    assert fetch_bytes(download, author) == raw
    for actor, denied in [(None, 401), (student, 403)]:
        for path in (route, preview, download):
            assert selected not in page(path, actor, denied)
    asset_paths = [f'/api/v1{prefix}/lessons/{mid}/assets/{asset["assetId"]}' for prefix in ("", *placements)]
    for path in asset_paths:
        assert raw not in fetch_bytes(path, student, 404)
    for course in placements:
        old = page(course + "/lessons/" + mid, student)
        assert source["body"]["text"] in old and selected not in old and "sketch.txt" not in old

    await release(final)
    published = (await read())["publication"]["released"]
    assert published == final["publication"]["version"]
    for path in asset_paths:
        assert fetch_bytes(path, student) == raw
    for course in placements:
        lesson = course + "/lessons/" + mid
        new = page(lesson, student)
        assert selected in new and "sketch.txt" in new and source["body"]["text"] not in new
        assert expect(200, course[1:], session=student)[1]["progress"]["done"] == 1
    expect(200, "delegation/revoke", {}, author)
    await command("read", materialId=mid, error="sign_in_required")
    await command("append", materialId=mid, body=alternative, error="sign_in_required")
    assert expect(200, "materials", dict(action="read", materialId=mid), author)[1]["draft"] == final["draft"]
    browser("open", web + route)
    browser("wait", "--text", selected)
    return dict(sourceVersion="sha256:" + sha256(original).hexdigest(), materialId=mid, preview=preview,
                placements=list(placements), publishedVersion=published,
                acceptedAt=None, synthetic=True)


registry = Path(".evidence/feature-checks/114.json")


def write_registry(data):
    with NamedTemporaryFile(dir=registry.parent, delete=False) as stream:
        stream.write(data)
        temp = Path(stream.name)
    temp.chmod(0o644)
    temp.replace(registry)


def displays(card, entry):
    status = {"passed": "Проверено", "failed": "Проверка не прошла"}[entry["result"]]
    identity = f'<code>{entry["revision"]}</code> · {entry["reference"]}</p>'
    rows = [row for row in re.findall(r"<li>(.*?)</li>", card, re.S) if identity in row]
    if len(rows) != 1:
        return False
    header, _, body = rows[0].partition("</strong>")
    actual = re.findall(r"<p>(?:<strong>Фактически</strong> )?([^<]*)</p>", body)
    return status in header.removeprefix("<strong>").split(" · ") and entry["actual"] in actual


def record(receipt, author):
    day = datetime.now(timezone.utc).date().isoformat()
    path = folder / "receipt.json"
    reference = path.relative_to(".evidence").as_posix()
    actual = ("Локальная репетиция. Кабинет и MCP показали один черновик. Конфликт остановил выпуск. "
              "Черновик и файл закрыты для гостя и ученика. Оба курса обновились с сохранением прогресса. "
              "После отзыва MCP отказал в чтении и записи. Внешнее подключение и личная приёмка не проверялись.")
    entry = dict(revision=revision, date=day, result="passed", provider="controlled", actual=actual, reference=reference)
    results = {
        "automatic": "При конфликте оба курса сохранили прежний текст. До выпуска три ссылки на вложение вернули 404. После выпуска ученик получил исходный файл по каждой ссылке. Прогресс сохранён. Отозванный клиент получил отказ.",
        "browser": "Автор исправил блок, увидел оба варианта, разрешил конфликт и открыл предпросмотр.",
        "external": None,
        "owner": None,
    }
    report = {**entry, **receipt, "results": results, "video": "editor.webm", "source": "source.json"}
    registry.parent.mkdir(parents=True, exist_ok=True)
    previous = registry.read_bytes() if registry.exists() else None
    records = json.loads(previous) if previous is not None else {}
    records.setdefault("evidence", []).append({
        **entry, "result": "failed", "actual": "Сверка карточки пока не завершена.",
    })

    def verify_card():
        # A bind mount can still expose the previous file immediately after replace().
        deadline = monotonic() + 3
        while True:
            card = page("/author/verification", author).split('<article id="check-114">')[1].split("</article>")[0]
            assert 'data-status="in-progress"' in card
            if displays(card, records["evidence"][-1]):
                return card
            if monotonic() >= deadline:
                raise AssertionError("Missing or inconsistent editorial evidence")
            sleep(0.05)

    write_registry(json.dumps(records, ensure_ascii=False, indent=2).encode())
    try:
        assert not displays(verify_card(), entry), "A previous success masked the failed entry"
        path.write_text(json.dumps(report, ensure_ascii=False, indent=2))
        records["evidence"][-1] = entry
        write_registry(json.dumps(records, ensure_ascii=False, indent=2).encode())
        verify_card()
    except BaseException:
        path.unlink(missing_ok=True)
        if previous is None:
            registry.unlink()
        else:
            write_registry(previous)
        raise
    print(path)


def check_denied_verification(receipt, student):
    before = registry.read_bytes() if registry.exists() else None
    try:
        record(receipt, student)
    except AssertionError as error:
        assert error.args == (("/author/verification", 403, 200),), error
    else:
        raise AssertionError("A student verified the editorial rehearsal")
    assert (registry.read_bytes() if registry.exists() else None) == before, "Verification changed history"
    assert not (folder / "receipt.json").exists(), "Failed verification left a receipt"


async def run():
    email, author = account()
    _, student = account()
    role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
    output(*role, "grant", data=email)
    try:
        with TemporaryDirectory() as directory:
            env = {**os.environ, "XDG_CONFIG_HOME": directory}
            fingerprint = output("env", "XDG_CONFIG_HOME=" + directory, "./author-mcp", "setup", status["project"])
            expect(200, "delegation/connect", {"fingerprint": fingerprint}, author)
            try:
                async with stdio_client(StdioServerParameters(command="./author-mcp", env=env)) as pair:
                    async with ClientSession(*pair) as client:
                        await client.initialize()
                        receipt = await rehearse(client, author, student)
            finally:
                if expect(200, "delegation/context", session=author)[1]["connected"]:
                    expect(200, "delegation/revoke", {}, author)
            check_denied_verification(receipt, student)
            record(receipt, author)
    finally:
        try:
            browser("close")
        finally:
            output(*role, "revoke", data=email)


asyncio.run(run())
