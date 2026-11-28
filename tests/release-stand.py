"""Rehearse an immutable release and repair a failed migration against real PostgreSQL."""
import argparse
import datetime
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def run(*args, check=True):
    return subprocess.run(args, cwd=checkout, check=check, text=True, capture_output=True)


def deploy():
    result = run("./stand", "up", "--release", check=False)
    assert result.returncode == 0, result.stderr[-5000:]
    status = json.loads(result.stdout)
    assert status["health"] == "ready" and status["url"].startswith("https://127.0.0.1:")
    with urlopen(status["url"] + "/api/v1/stand", context=ssl.create_default_context(
            cafile=status["certificate"]), timeout=5) as response:
        sample = json.load(response)
    assert sample["revision"] == status["revision"] == run("git", "rev-parse", "HEAD").stdout.strip()
    return status, sample


def fixture(sql, message):
    migration = checkout / "apps/server/modules/stand/migrations/999-rehearsal.sql"
    migration.write_text(sql)
    run("git", "add", str(migration))
    run("git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", message)
    return run("git", "rev-parse", "HEAD").stdout.strip()


def containers(project):
    return run("docker", "ps", "-aq", "--no-trunc", "--filter",
               "label=com.docker.compose.project=" + project).stdout.split()


def rehearse():
    first, sample = deploy()
    assert sample["sample"] == "Пробный урок"
    project = first["project"]
    manifest = first["manifest"]
    assert manifest["revision"] == first["revision"]
    assert set(manifest["images"]) == {"api", "web", "worker", "telegram", "migrate", "mailpit", "postgres", "ingress"}
    assert all("@sha256:" in image for image in manifest["images"].values())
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
    again, _ = deploy()
    assert again["manifest"] == manifest and containers(project) == container_ids
    psql = ["docker", "exec", "-i", project + "-postgres-1", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform"]
    run(*psql, "-c", "UPDATE stand.samples SET title='synthetic-retained' WHERE id=1")
    broken = fixture("UPDATE stand.samples SET title='should-roll-back';\nSELECT 1 / 0;\n", "Synthetic failed deployment")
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
                    waiting = run(*psql, "-c", "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted")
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
    repaired = fixture("SELECT 1;\n", "Synthetic forward repair")
    restored, sample = deploy()
    assert restored["revision"] == repaired and restored["project"] == project and sample["sample"] == "synthetic-retained"
    return dict(revision=first["revision"], images=manifest["images"], repeat="same containers",
                concurrent="refused", migration=dict(revision=broken, sqlstate="22012", rolledBack=True),
                repair=dict(revision=repaired, sample=sample["sample"]), https="verified", provider="controlled")


parser = argparse.ArgumentParser()
parser.add_argument("--evidence", type=Path)
args = parser.parse_args()
with tempfile.TemporaryDirectory() as directory:
    checkout = Path(directory) / "checkout"
    subprocess.run(["git", "clone", "--quiet", "--no-local", str(ROOT), str(checkout)], check=True)
    run("git", "checkout", "--quiet", "--detach",
        subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip())
    try:
        report = rehearse()
    finally:
        run("./stand", "clean")
print(json.dumps(report, ensure_ascii=False))
if args.evidence:
    report_path = args.evidence / "release.json"
    reference = report_path.resolve().relative_to((ROOT / ".evidence").resolve()).as_posix()
    args.evidence.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2))
    registry = ROOT / ".evidence/feature-checks/42.json"
    registry.parent.mkdir(parents=True, exist_ok=True)
    local = json.loads(registry.read_text()) if registry.exists() else {}
    entry = dict(revision=report["revision"], date=datetime.date.today().isoformat(), result="passed",
                 provider="controlled", reference=reference,
                 actual="HTTPS и digest всех процессов совпали. Повтор сохранил контейнеры. Вторая выкладка отклонена. После SQLSTATE 22012 исправляющая сборка открыла прежнюю запись.")
    if entry not in local.setdefault("evidence", []):
        local["evidence"].append(entry)
    with tempfile.NamedTemporaryFile(mode="w", dir=registry.parent, delete=False) as temporary:
        json.dump(local, temporary, ensure_ascii=False, indent=2)
    Path(temporary.name).chmod(0o644)
    Path(temporary.name).replace(registry)
