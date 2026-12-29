#!/usr/bin/env python3
"""Install the image that Harness checked and published. Runs on the owner's computer.

GitHub holds no production credentials: every decision about a revision and an image is made here,
and tools/deploy_server.py does the work on the host. See docs/design/deploy.md.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
import tarfile
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.deploy_migrations import findings  # noqa: E402
from tools.release_bundle import checksum, verify_archive  # noqa: E402

REPOSITORY = "KirillSachkov/author-platform"
WORKFLOW = "harness.yml"
IMAGE = "ghcr.io/kirillsachkov/author-platform"
SERVICES = ("api", "web", "worker", "telegram", "bridge")
MIGRATIONS = "apps/server/modules/"
SETTINGS = {"ssh": r"[A-Za-z0-9][A-Za-z0-9._@-]*", "directory": r"(?:/[A-Za-z0-9._-]+)+",
            "origin": r"https://[A-Za-z0-9.-]+(?::\d+)?", "image": r"[a-z0-9][a-z0-9.:/_-]*"}
MANIFESTS = ("application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json",
             "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json")
# The host reads exactly the announced number of bytes, so a cut connection cannot run half a script.
BOOTSTRAP = """import os,sys
def take(size):
    data=b""
    while len(data)<size:
        part=os.read(0,size-len(data))
        if not part: sys.exit("Соединение прервалось до начала работы")
        data+=part
    return data
source,request=take(int(sys.argv[1])),take(int(sys.argv[2]))
exec(compile(source,"deploy_server.py","exec"),{"__name__":"__main__","REQUEST":request})"""


def output(*command, check=True):
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
    if check and result.returncode:
        raise SystemExit("Команда " + " ".join(command[:3]) + " завершилась с ошибкой: " + result.stderr.strip()[-600:])
    return result.stdout.strip() if check else result


def private_json(path, name, missing=""):
    """Read a file only its owner can open. The repository is public, so the file has to lie outside the checkout."""
    try:
        path = Path(path).resolve(strict=True)
        info = path.stat()
        if (path.is_relative_to(ROOT) or not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) not in (0o400, 0o600)):
            raise SystemExit(f"{name}: нужен личный файл 0600 вне рабочей копии")
        return json.loads(path.read_text())
    except OSError:
        raise SystemExit(f"{name}: не удалось открыть файл{missing}") from None
    except ValueError:
        raise SystemExit(f"{name}: нужен объект JSON") from None


def read_settings():
    value = private_json(os.environ.get("AUTHOR_DEPLOY_CONFIG_FILE") or Path.home() / ".config/author-platform/deploy.json",
                         "Настройки выпуска ~/.config/author-platform/deploy.json")
    if (not isinstance(value, dict) or not {"ssh", "directory", "origin"} <= set(value) <= set(SETTINGS)
            or any(not isinstance(text, str) or not re.fullmatch(SETTINGS[name], text) for name, text in value.items())):
        raise SystemExit("Проверь настройки выпуска: нужны ssh, directory и origin с адресом https")
    return dict({"image": IMAGE}, **value)


def remote(settings, action, payload=None, capture=False, **request):
    """Stream the host script. The payload, an image archive, follows it in the same channel."""
    source = (ROOT / "tools/deploy_server.py").read_bytes()
    order = json.dumps(dict(request, action=action, directory=settings["directory"], origin=settings["origin"])).encode()
    command = shlex.join(["python3", "-I", "-c", BOOTSTRAP, str(len(source)), str(len(order))])
    process = subprocess.Popen(["ssh", "-T", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
                                settings["ssh"], command], stdin=subprocess.PIPE, stdout=subprocess.PIPE if capture else None)
    try:
        with process.stdin as channel:
            channel.write(source + order)
            if payload:
                payload(channel)
    except BrokenPipeError:
        pass  # The exit code tells why the host stopped reading.
    text = process.stdout.read() if capture else None
    return process.wait(), text


def host_facts(settings, digest=None):
    code, text = remote(settings, "facts", capture=True, image=settings["image"], digest=digest)
    if code:
        raise SystemExit("Не удалось прочитать состояние: сервер недоступен или ответил ошибкой")
    return json.loads(text)


def change(settings, action, payload=None, **request):
    try:
        code, _ = remote(settings, action, payload, **request)
    except KeyboardInterrupt:
        code = 255
    if code == 255:
        raise SystemExit("Связь с сервером прервалась. Начатый выпуск сервер закончит или отменит сам. "
                         "Итог покажет python3 tools/deploy.py status")
    if code:
        raise SystemExit(code)


def registry_manifest(image, reference):
    """Read a manifest the way an anonymous host would. None means the package is absent or private."""
    host, name = image.split("/", 1)
    scheme = "http" if re.fullmatch(r"(?:127\.0\.0\.1|localhost)(?::\d+)?", host) else "https"
    url = f"{scheme}://{host}/v2/{name}/manifests/{reference}"
    headers = {"Accept": ", ".join(MANIFESTS)}
    try:
        try:
            with urlopen(Request(url, headers=headers), timeout=20) as reply:
                return reply.read()
        except HTTPError as error:
            challenge = dict(re.findall(r'(\w+)="([^"]*)"', error.headers.get("WWW-Authenticate") or ""))
            if error.code != 401 or "realm" not in challenge:
                return None
        query = urlencode({key: challenge[key] for key in ("service", "scope") if key in challenge})
        with urlopen(challenge["realm"] + "?" + query, timeout=20) as reply:
            token = json.load(reply)["token"]
        with urlopen(Request(url, headers=dict(headers, Authorization="Bearer " + token)), timeout=20) as reply:
            return reply.read()
    except (URLError, TimeoutError, ValueError, KeyError):
        return None


def download(run, name, directory):
    return output("gh", "run", "download", str(run), "--repo", REPOSITORY, "--name", name, "--dir", str(directory),
                  check=False).returncode == 0


def checked_run(sha):
    """The last push run of Harness for this commit, only when it succeeded."""
    reply = output("gh", "run", "list", "--repo", REPOSITORY, "--workflow", WORKFLOW, "--commit", sha, "--event", "push",
                   "--branch", "main", "--limit", "20", "--json", "databaseId,headSha,status,conclusion", check=False)
    try:
        runs = [run for run in json.loads(reply.stdout) if run["headSha"] == sha] if reply.returncode == 0 else []
    except (ValueError, KeyError, TypeError):
        runs = []
    last = max(runs, key=lambda run: run["databaseId"], default=None)
    return last["databaseId"] if last and (last["status"], last["conclusion"]) == ("completed", "success") else None


def attested(raw, sha, scratch):
    """The attestation covers the digest, which is the checksum of the manifest itself. No registry login is needed."""
    path = scratch / "attested-manifest.json"
    path.write_bytes(raw)
    return output("gh", "attestation", "verify", str(path), "--repo", REPOSITORY,
                  "--signer-workflow", f"{REPOSITORY}/.github/workflows/{WORKFLOW}", "--source-ref", "refs/heads/main",
                  "--source-digest", sha, "--deny-self-hosted-runners", check=False).returncode == 0


def find_image(settings, sha, run, scratch):
    """Return (digest, public, refusal)."""
    raw = registry_manifest(settings["image"], sha)
    public = raw is not None
    if not public:
        # A private package answers like an absent one. The same run keeps the published manifest as an artifact.
        if not run or not download(run, "image-" + sha, scratch):
            return None, False, "Образ этого коммита не опубликован"
        raw = (scratch / "manifest.json").read_bytes()
    digest = "sha256:" + hashlib.sha256(raw).hexdigest()
    if not attested(raw, sha, scratch):
        return digest, public, "GitHub не подтвердил подпись сборки для образа " + digest
    return digest, public, None


def is_ancestor(old, new):
    return output("git", "merge-base", "--is-ancestor", old, new, check=False).returncode == 0


def short(revision):
    return revision[:8] if revision else "неизвестно"


def image_sources(sha):
    """What the image is built from, as git paths: the COPY lines of the Dockerfile and the file itself. In doubt everything."""
    text = output("git", "show", f"{sha}:Dockerfile", check=False).stdout
    sources = {"Dockerfile", ".dockerignore"}
    for line in re.findall(r"^\s*(?:COPY|ADD)\b.*|--mount=.*", text, re.MULTILINE | re.IGNORECASE):
        command, *words = line.split()
        paths = [word for word in words if not word.startswith("--")]
        if any(word.startswith("--from=") for word in words):
            continue
        if command.upper() != "COPY" or len(paths) < 2 or re.search(r"[\[\\$]|<<", line):
            return ["."]
        sources.update(paths[:-1])
    return sorted(sources) if "COPY" in text else ["."]


def product_changed(old, sha):
    return output("git", "diff", "--quiet", "--no-renames", old, sha, "--", *image_sources(sha), check=False).returncode != 0


def migrations_of(revision):
    files = output("git", "ls-tree", "-r", "--name-only", revision, "--", MIGRATIONS).splitlines()
    return {path.removeprefix(MIGRATIONS) for path in files if re.search(r"/migrations/[^/]+\.sql$", path)}


def returning(facts, sha):
    """Migrations the database will lose when the interrupted release is resolved: the copy made before them returns.

    The host decides the same way in Host.changed_data. Without a known earlier version every migration may return."""
    operation = facts["operation"]
    if not operation or operation["kind"] != "apply" or operation["phase"] not in ("migrating", "switching"):
        return set()
    earlier = (facts["current"] or {}).get("revision")
    return set(facts["migrations"]) - (migrations_of(earlier) if earlier and is_ancestor(earlier, sha) else set())


def show_migrations(sha, pending, allowed):
    """Print what the new migrations do to the data. Return the refusals and the names that needed a permission."""
    refusals, dangerous = [], []
    print("Новые миграции: " + (str(len(pending)) if pending else "нет"))
    for name in pending:
        print("  " + name)
        lines = []
        for item in findings(output("git", "show", f"{sha}:{MIGRATIONS}{name}")):
            print(f"    строка {item.line}: {item.meaning} – {item.command}")
            if item.dangerous and str(item.line) not in lines:
                lines.append(str(item.line))
        if lines:
            dangerous.append(name)
        if lines and name not in allowed:
            refusals.append(f"Опасная миграция {name}, строки: {', '.join(lines)}. Прочитай файл целиком. Данные людей "
                            f"целы во всех строках – добавь --allow-migration {name}, иначе спроси владельца")
    if dangerous:
        print("После rollback база останется изменённой. Проверь, что прежняя версия с ней работает и нужные данные не пропадут")
    return refusals, dangerous


def describe(release):
    return "нет" if not release else short(release["revision"]) + ("" if release["digest"] else " (ручная установка)")


def prepare(settings, requested, scratch, allowed=()):
    """Collect everything a deployment depends on and print it. Nothing changes here."""
    if requested and not re.fullmatch(r"[a-f0-9]{40}", requested):
        raise SystemExit("Укажи полный SHA из 40 знаков")
    output("git", "fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main")
    sha = requested or output("git", "rev-parse", "refs/remotes/origin/main")
    if not is_ancestor(sha, "refs/remotes/origin/main"):
        raise SystemExit(f"Коммита {short(sha)} нет в main")
    refusals = []
    run = checked_run(sha)
    if not run:
        refusals.append("Нет успешного прогона Harness для этого коммита в main")
    digest, public, refusal = find_image(settings, sha, run, scratch)
    if refusal:
        refusals.append(refusal)
    facts = host_facts(settings, digest)
    if facts["busy"]:
        refuse(["На сервере уже идёт выпуск"])

    print("Цель: " + sha + " – " + output("git", "log", "-1", "--format=%s", sha))
    print("Сейчас работает:")
    known = set()
    for name in SERVICES:
        service = facts["services"].get(name) or {}
        revision = service.get("revision")
        print(f"  {name}: {short(revision)}" + ("" if service.get("running") else ", остановлен"))
        if revision and is_ancestor(revision, sha):
            known.add(revision)
        else:
            refusals.append(f"Версия {name} ({short(revision)}) не предшествует цели")
    if known:
        commits = output("git", "log", "--first-parent", "--format=%h %s", sha, "--not",
                         output("git", "merge-base", "--octopus", *sorted(known))).splitlines()
        print(f"Коммитов в main: {len(commits)}")
        for line in commits[:15]:
            print("  " + line)
        if len(commits) > 15:
            print(f"  и ещё {len(commits) - 15}")
    target = migrations_of(sha)
    # The host tells None when it could not read the database: then every old migration would look new.
    readable, applied = facts["migrations"] is not None, set(facts["migrations"] or ())
    if readable:
        migration_refusals, dangerous = show_migrations(sha, sorted(target - applied | target & returning(facts, sha)), allowed)
    else:
        print("Новые миграции: неизвестно, базу не удалось прочитать")
        migration_refusals, dangerous = [], None
    foreign = sorted(applied - target)
    versions = {(facts["services"].get(name) or {}).get("revision") for name in SERVICES}
    # A stopped service, a missing migration or an unfinished release leaves something to install.
    nothing = (not facts["operation"] and readable and target == applied and versions == known
               and all(facts["services"][name].get("running") for name in SERVICES)
               and not any(product_changed(version, sha) for version in known))
    if nothing:
        for problem in facts["problems"]:
            print("Внимание: " + problem)
        print("Выпускать нечего: продукт не менялся, работает " + ", ".join(short(version) for version in sorted(known)))
        return dict(sha=sha, facts=facts, nothing=True, migration_refusals=[], dangerous=[], refusals=[])
    if foreign:
        refusals.append("В базе есть миграции, которых нет в цели: " + ", ".join(foreign))
    if facts["downtime"] is not None:
        print(f"Ожидаемый простой: около {facts['downtime']} с, как в прошлый раз")
    else:
        print("Ожидаемый простой: до двух минут, прошлых замеров нет")
    if digest:
        delivery = "сервер скачает из реестра" if public else "пакет закрыт, образ пойдёт через ssh"
        print(f"Образ: {digest}, " + ("уже на сервере" if facts["image"] else delivery))
    refusals.extend(facts["problems"])
    return dict(sha=sha, run=run, digest=digest, public=public, facts=facts, nothing=False,
                refusals=refusals, migration_refusals=migration_refusals, dangerous=dangerous)


def write_archive(channel, images, digest, name):
    """Stream one image out of the checked bundle. Docker verifies every blob against its digest."""
    with tarfile.open(images) as source, tarfile.open(fileobj=channel, mode="w|") as target:
        def add(path, raw):
            member = tarfile.TarInfo(path)
            member.size = len(raw)
            target.addfile(member, io.BytesIO(raw))

        index = json.load(source.extractfile("index.json"))
        entry, = [item for item in index["manifests"] if item["digest"] == digest]
        add("oci-layout", source.extractfile("oci-layout").read())
        add("index.json", json.dumps(dict(index, manifests=[
            dict(entry, annotations={"io.containerd.image.name": name + "@" + digest})])).encode())
        queue, sent = [entry], set()
        while queue:
            item = queue.pop()
            if item["digest"] in sent:
                continue
            sent.add(item["digest"])
            path = "blobs/sha256/" + item["digest"].removeprefix("sha256:")
            raw = source.extractfile(path).read()
            add(path, raw)
            if re.search(r"\.(?:index|manifest)\.", item.get("mediaType", "")):
                value = json.loads(raw)
                queue += [*value.get("manifests", []), *value.get("layers", []), *([value["config"]] if "config" in value else [])]


def send_image(settings, plan, scratch):
    sha, digest = plan["sha"], plan["digest"]
    print("Скачиваю проверенный комплект и передаю образ через ssh")
    if not download(plan["run"], "bundle-" + sha, scratch / "bundle"):
        raise SystemExit("Комплект этого прогона больше недоступен. Открой пакет для чтения или повтори Harness")
    description = json.loads((scratch / "bundle/release.json").read_text())
    images = scratch / "bundle/images.tar"
    if checksum(images) != description["imagesSha256"]:
        raise SystemExit("Контрольная сумма комплекта отличается")
    verify_archive(images, description["manifest"])
    if description["manifest"]["images"]["api"].split("@")[1] != digest:
        raise SystemExit("В комплекте другой образ приложения")
    change(settings, "load", lambda channel: write_archive(channel, images, digest, settings["image"]),
           image=settings["image"], digest=digest)


def refuse(reasons):
    reasons = list(reasons)
    for reason in reasons:
        print("Отказ: " + reason, file=sys.stderr)
    if reasons:
        raise SystemExit(1)


def show_plan(settings, requested, allowed):
    with tempfile.TemporaryDirectory() as directory:
        plan = prepare(settings, requested, Path(directory), allowed)
    operation = plan["facts"]["operation"]
    refuse([*unused_permissions(plan, allowed), *plan["migration_refusals"], *plan["refusals"],
            *([operation.get("choice") or "Есть незавершённый выпуск, команда apply сначала разберёт его"] if operation else [])])
    if plan["nothing"]:
        return
    print("Можно ставить: python3 tools/deploy.py apply " + " ".join([plan["sha"], *("--allow-migration " + name for name in allowed)]))


def unused_permissions(plan, allowed):
    if plan["dangerous"] is None:
        return []
    return [f"Ключ --allow-migration назван для {name}, но такой опасной миграции в этом выпуске нет"
            for name in allowed if name not in plan["dangerous"]]


def apply(settings, requested, allowed):
    with tempfile.TemporaryDirectory() as directory:
        scratch = Path(directory)
        plan = prepare(settings, requested, scratch, allowed)
        operation = plan["facts"]["operation"]
        # The guard comes before everything that changes the server, the way back from an interrupted release included.
        refuse([*unused_permissions(plan, allowed), *plan["migration_refusals"], *filter(None, [operation and operation.get("choice")])])
        if operation:
            print("Сначала разбираю незавершённый выпуск")
            change(settings, "resolve")
            plan = prepare(settings, requested, scratch, allowed)
        refuse([*plan["migration_refusals"], *plan["refusals"]])
        if plan["nothing"]:
            return
        if not plan["public"] and not plan["facts"]["image"]:
            send_image(settings, plan, scratch)
        before = {name: plan["facts"]["services"][name]["revision"] for name in SERVICES}
        change(settings, "apply", image=settings["image"], digest=plan["digest"], revision=plan["sha"], before=before)


def rollback(settings, data):
    facts = host_facts(settings)
    refuse(["На сервере уже идёт выпуск"] if facts["busy"] else [])
    if facts["operation"] and facts["operation"]["phase"] != "open":
        refuse([facts["operation"]["choice"]] if facts["operation"].get("choice") and not data else [])
        print("Выпуск прервался до открытия входа. Возвращаю прежнюю версию")
        change(settings, "resolve", data=data)
        return
    refuse(["Выбор о базе нужен только для выпуска, прерванного до открытия входа"] if data else [])
    refuse([] if facts["previous"] else ["Нет записи о прежнем выпуске"])
    print("Возвращаю образы " + describe(facts["previous"]) + ". База остаётся текущей")
    change(settings, "rollback")


def status(settings):
    facts = host_facts(settings)
    print("Текущий выпуск: " + (describe(facts["current"]) if facts["current"] else "записи нет, установлено вручную"))
    for name in SERVICES:
        service = facts["services"].get(name) or {}
        print(f"  {name}: {short(service.get('revision'))}, " + ("работает" if service.get("running") else "остановлен"))
    print("Прежний выпуск: " + describe(facts["previous"]))
    operation = facts["operation"]
    print("Незавершённый выпуск: " + (f"{short(operation['revision'])}, этап {operation['phase']}"
                                      + (", сервер работает" if facts["busy"] else "") if operation else "нет"))
    for problem in filter(None, [operation and operation.get("choice"), *facts["problems"]]):
        print("Внимание: " + problem)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Выпуск проверенного образа на рабочий сервер")
    parser.add_argument("action", nargs="?", default="plan", choices=["plan", "apply", "rollback", "status"])
    parser.add_argument("sha", nargs="?", help="полный SHA коммита main, по умолчанию последний")
    data = parser.add_mutually_exclusive_group()
    data.add_argument("--keep-data", dest="data", action="store_const", const="keep",
                      help="rollback прерванного выпуска: оставить текущую базу")
    data.add_argument("--restore-data", dest="data", action="store_const", const="restore",
                      help="rollback прерванного выпуска: вернуть базу из копии, новые записи пропадут с сайта")
    parser.add_argument("--allow-migration", dest="allowed", action="append", default=[], metavar="МИГРАЦИЯ",
                        help="plan и apply: разрешить одну опасную миграцию, название как в plan. Только если данные людей целы или владелец согласился")
    args = parser.parse_args()
    if args.data and args.action != "rollback":
        parser.error("флаги о базе относятся только к rollback")
    if args.allowed and args.action not in ("plan", "apply"):
        parser.error("--allow-migration относится только к plan и apply")
    sys.stdout.reconfigure(line_buffering=True)
    os.umask(0o077)
    options = read_settings()
    if args.action in ("plan", "apply"):
        {"plan": show_plan, "apply": apply}[args.action](options, args.sha, args.allowed)
    elif args.action == "rollback":
        rollback(options, args.data)
    else:
        status(options)
