"""Rehearse an immutable release and repair a failed migration against real PostgreSQL."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import runpy
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]


def run(*args, check=True):
    result = subprocess.run(args, cwd=checkout, text=True, capture_output=True)
    for line in result.stderr.splitlines():
        if line.startswith("::warning::"):  # A retry of the infrastructure stays visible.
            print(line, file=sys.stderr, flush=True)
    if check:
        result.check_returncode()
    return result


def deploy(*options):
    result = run("./stand", "up", "--release", *options, check=False)
    assert result.returncode == 0, result.stderr[-5000:]
    status = json.loads(result.stdout)
    assert status["health"] == "ready" and status["url"].startswith("https://127.0.0.1:")
    with urlopen(status["url"] + "/api/v1/stand", context=ssl.create_default_context(
            cafile=status["certificate"]), timeout=5) as response:
        sample = json.load(response)
    assert sample["revision"] == status["revision"] == run("git", "rev-parse", "HEAD").stdout.strip()
    return status, sample


def verify_https_origin(status):
    origin = status["url"]
    tls = ssl.create_default_context(cafile=status["certificate"])
    with urlopen(origin + "/", context=tls, timeout=10) as home:
        assert b"data-local-role" not in home.read()
    request = Request(origin + "/api/v1/auth/local-role", data=b'{"role":"author"}',
                      headers={"Origin": origin, "Content-Type": "application/json"})
    try:
        reply = urlopen(request, context=tls, timeout=10)
    except HTTPError as error:
        reply = error
    with reply:
        assert reply.status == 404 and not reply.headers.get("Set-Cookie")
    url = origin + "/api/v1/auth/request-code"
    body = json.dumps({"email": "release-reader@example.test"}).encode()
    for source, expected in ((origin.replace("https://", "http://", 1), 403), (origin, 200)):
        request = Request(url, data=body, headers={"Origin": source, "Content-Type": "application/json"})
        try:
            reply = urlopen(request, context=tls, timeout=10)
        except HTTPError as error:
            reply = error
        with reply:
            assert reply.status == expected
            assert json.load(reply) == ({"ok": True} if expected == 200 else {"error": "forbidden"})


def commit_migration(sql, message):
    migration = checkout / "apps/server/modules/stand/migrations/999-rehearsal.sql"
    migration.write_text(sql)
    run("git", "add", str(migration))
    run("git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", message)
    return run("git", "rev-parse", "HEAD").stdout.strip()


def containers(project):
    return run("docker", "ps", "-aq", "--no-trunc", "--filter",
               "label=com.docker.compose.project=" + project).stdout.split()


def make_image(bundle):
    """Build the images, start all services from them and export them. A merge of a proved tree needs only this:
    receive-release then starts the bundle on a clean Docker. Returns the running release and the report."""
    first, sample = deploy()
    assert sample["sample"] == "Пробный урок"
    manifest = first["manifest"]
    assert manifest["revision"] == first["revision"]
    assert set(manifest["images"]) == {"api", "web", "worker", "telegram", "migrate", "mailpit", "postgres", "ingress"}
    assert all("@sha256:" in image for image in manifest["images"].values())
    verify_https_origin(first)
    transfer = json.loads(run("./stand", "export", "--bundle", bundle).stdout)
    print(f"Образ собран, запущен и сохранён за {time.monotonic() - started:.0f} с", file=sys.stderr, flush=True)
    return first, dict(revision=first["revision"], bundleId=transfer["bundleId"], images=manifest["images"],
                       https="verified", provider="controlled")


def rehearse(first):
    """Repeat the release, break it by a migration and repair it. Returns what was seen."""
    project, manifest = first["project"], first["manifest"]
    container_ids = containers(project)
    for service in manifest["images"]:
        details = json.loads(run("docker", "inspect", project + "-" + service + "-1").stdout)[0]
        assert details["Config"]["Image"] == manifest["images"][service]
        networks = details["NetworkSettings"]["Networks"]
        if service != "ingress" and service != "migrate":
            assert list(networks) == [project + "_default"]
        if service != "ingress":
            assert not any((details["HostConfig"]["PortBindings"] or {}).values())
    assert json.loads(run("docker", "network", "inspect", project + "_default").stdout)[0]["Internal"]
    check_drafts = runpy.run_path(str(ROOT / "tests/release_drafts.py"))["inspect_drafts"]
    again, _ = deploy()
    assert again["manifest"] == manifest and containers(project) == container_ids
    psql = ["docker", "exec", "-i", project + "-postgres-1", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform"]
    run(*psql, "-c", "UPDATE stand.samples SET title='synthetic-retained' WHERE id=1")
    # A draft with a file must survive both updates below.
    probe = {}
    check_drafts(first, probe)
    broken = commit_migration("UPDATE stand.samples SET title='should-roll-back';\nSELECT 1 / 0;\n", "Synthetic failed deployment")
    # Hold the migration at its normal PostgreSQL advisory lock until the contender has returned.
    with subprocess.Popen(psql, cwd=checkout, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as db:
        db.stdin.write("BEGIN; SELECT pg_advisory_xact_lock(270023); SELECT 'locked';\n")
        db.stdin.flush()
        while db.stdout.readline().strip() != "locked":
            assert db.poll() is None
        with subprocess.Popen(["./stand", "up", "--release"], cwd=checkout, text=True,
                              stdout=subprocess.DEVNULL, stderr=tempfile.TemporaryFile(mode="w+")) as updating:
            try:
                deadline = time.monotonic() + 120
                while time.monotonic() < deadline:
                    waiting = run(*psql, "-c", "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND classid=0 AND objid=270023 AND objsubid=1 AND NOT granted")
                    if int(waiting.stdout):
                        break
                    assert updating.poll() is None, "Выкладка завершилась до миграции"
                    time.sleep(0.5)
                else:
                    raise AssertionError("Не дождались попытки миграции")
                competing = run("./stand", "up", "--release", check=False)
                assert competing.returncode and "уже выполняется" in competing.stderr, competing.stderr
            finally:
                db.stdin.write("ROLLBACK;\n\\q\n")
                db.stdin.flush()
            assert updating.wait(timeout=120) != 0
    status = json.loads(run("./stand", "status").stdout)
    assert status["revision"] == broken and status["health"] != "ready"
    logs = run("docker", "logs", project + "-migrate-1")
    assert "22012" in logs.stderr
    assert run(*psql, "-c", "SELECT title FROM stand.samples WHERE id=1").stdout.strip() == "synthetic-retained"
    run("git", "checkout", "--quiet", "--detach", first["revision"])
    older = run("./stand", "up", "--release", check=False)
    assert older.returncode and "исправляющая ревизия" in older.stderr
    run("git", "checkout", "--quiet", "--detach", broken)
    repaired = commit_migration("SELECT 1;\n", "Synthetic forward repair")
    restored, sample = deploy()
    assert restored["revision"] == repaired and restored["project"] == project and sample["sample"] == "synthetic-retained"
    check_drafts(restored, probe)
    return dict(draftsPreserved=True, repeat="same containers",
                concurrent="refused", migration=dict(revision=broken, sqlstate="22012", rolledBack=True),
                repair=dict(revision=repaired, sample=sample["sample"]))


def restore(bundle, report):
    """Start the exported bundle in a clean project after two damaged copies of it were refused."""
    global checkout
    checkout = directory / "restored"
    subprocess.run(["git", "clone", "--quiet", str(bundle / "source.bundle"), str(checkout)], check=True)
    run("git", "checkout", "--quiet", "--detach", revision)
    try:
        missing = run("docker", "image", "inspect", report["images"]["api"], check=False)
        assert missing.returncode, "Образ приложения должен отсутствовать до переноса"
        rejected = run("./stand", "up", "--release", "--bundle", bundle, "--bundle-id", "0" * 64, check=False)
        assert rejected.returncode and "Контрольная сумма" in rejected.stderr
        altered = directory / "wrong-service"
        altered.mkdir()
        for name in ("source.bundle", "images.tar"):
            (altered / name).symlink_to(bundle / name)
        description = json.loads((bundle / "release.json").read_text())
        description["manifest"]["images"]["web"] = description["manifest"]["images"]["postgres"]
        metadata = json.dumps(description).encode()
        (altered / "release.json").write_bytes(metadata)
        wrong = run("./stand", "up", "--release", "--bundle", altered, "--bundle-id",
                    hashlib.sha256(metadata).hexdigest(), check=False)
        assert wrong.returncode and "OCI revision образа отличается" in wrong.stderr, wrong.stderr[-2000:]
        status, sample = deploy("--bundle", bundle, "--bundle-id", report["bundleId"])
        assert sample["sample"] == "Пробный урок" and status["manifest"]["images"] == report["images"]
        verify_https_origin(status)
        report["sameOriginHttps"] = {"same": 200, "differentScheme": 403}
        report["transfer"] = "same OCI digests, clean project, verified HTTPS"
    finally:
        run("./stand", "clean")


def publish_report(directory, revision, result, actual, observed):
    checked_at = datetime.datetime.now(datetime.timezone.utc)
    stamp = checked_at.strftime("%Y%m%dT%H%M%S%fZ")
    report_path = directory / f"release-{revision}-{stamp}.json"
    reference = report_path.resolve().relative_to((ROOT / ".evidence").resolve()).as_posix()
    directory.mkdir(parents=True, exist_ok=True)
    with report_path.open("x") as file:
        json.dump(dict(observed, revision=revision, result=result, actual=actual), file, indent=2, ensure_ascii=False)
    registry = ROOT / ".evidence/feature-checks/42.json"
    registry.parent.mkdir(parents=True, exist_ok=True)
    local = json.loads(registry.read_text()) if registry.exists() else {}
    local.setdefault("evidence", []).append(dict(revision=revision, date=checked_at.date().isoformat(),
                                                result=result, provider="controlled", reference=reference, actual=actual))
    with tempfile.NamedTemporaryFile(mode="w", dir=registry.parent, delete=False) as temporary:
        json.dump(local, temporary, ensure_ascii=False, indent=2)
    Path(temporary.name).chmod(0o644)
    Path(temporary.name).replace(registry)


parser = argparse.ArgumentParser()
parser.add_argument("--evidence", type=Path)
parser.add_argument("--bundle-output", type=Path, help="сохранить переносимый комплект в новый каталог")
parser.add_argument("--image-only", action="store_true", help="собрать, запустить и сохранить образ без репетиции сбоев и переноса")
args = parser.parse_args()
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
directory = Path(tempfile.mkdtemp())
checkout = directory / "checkout"
bundle = args.bundle_output.resolve() if args.bundle_output else directory / "bundle"
stage, started = "сборка и запуск образа", time.monotonic()
try:
    subprocess.run(["git", "clone", "--quiet", "--no-local", str(ROOT), str(checkout)], check=True)
    run("git", "checkout", "--quiet", "--detach", revision)
    try:
        first, report = make_image(bundle)
        if not args.image_only:
            stage = "повтор выпуска и исправление миграции"
            report.update(rehearse(first))
    finally:
        run("./stand", "clean")
    if not args.image_only:
        stage = "перенос комплекта в чистый проект"
        restore(bundle, report)
    shutil.rmtree(directory)
except BaseException:
    if args.evidence:
        publish_report(args.evidence, revision, "failed", "Проверка завершилась с ошибкой на этапе «" + stage + "».",
                       dict(stage=stage))
    raise
print(json.dumps(report, ensure_ascii=False))
if args.evidence:
    publish_report(args.evidence, revision, "passed",
                   "Образ собран, все сервисы запущены из него, HTTPS отвечает." if args.image_only else
                   "HTTPS и digest совпали в двух проектах. Перенос восстановил образы без сборки. Повтор сохранил контейнеры. Конкурент получил отказ. После SQLSTATE 22012 исправляющая ревизия открыла прежнюю запись.", report)
