"""Launch two disposable checkouts against the normal machine-wide controller."""
import json
from pathlib import Path
import subprocess
import tempfile

def command(root, *args, check=True):
    return subprocess.run(args, cwd=root, capture_output=True, text=True, check=check)

def status(root):
    return json.loads(command(root, "./stand", "status").stdout)

with tempfile.TemporaryDirectory(prefix="platform-stand-test-") as scratch:
    roots = [Path(scratch) / name for name in ("first", "second")]
    for root in roots:
        command(".", "git", "clone", "--quiet", "--local", ".", str(root))
    if status(roots[0])["health"] != "stopped":
        raise SystemExit("Полный слот занят, проверка ожидает свободного стенда")
    try:
        # Write potentially large Compose logs to files to avoid pipe backpressure.
        with (Path(scratch) / "first.log").open("w+") as first, (Path(scratch) / "second.log").open("w+") as second:
            processes = [subprocess.Popen(["./stand", "up"], cwd=root, stdout=log, stderr=log)
                         for root, log in zip(roots, (first, second))]
            codes = [p.wait() for p in processes]
            if codes.count(0) != 1:
                for log in (first, second):
                    log.seek(0)
                    print(log.read()[-3000:])
                raise AssertionError(f"Expected one owner, got {codes}")
        owner, foreign = roots[codes.index(0)], roots[1 - codes.index(0)]
        before = status(owner)
        assert before["health"] == "ready" and before["owned"]
        assert not status(foreign)["owned"]
        assert "Слот занят" in command(foreign, "./stand", "stop", check=False).stderr
        repeated = json.loads(command(owner, "./stand", "up").stdout)
        assert repeated["project"] == before["project"] and repeated["url"] == before["url"]
        command(owner, "./stand", "stop")
        restarted = json.loads(command(owner, "./stand", "up").stdout)
        assert restarted["project"] == before["project"]
        command(owner, "python3", "tests/stand-smoke.py")
        command(owner, "./stand", "clean")
        broken = foreign / "apps/server/modules/stand/migrations/999-broken.sql"
        broken.write_text("SELECT 1 / 0;\n")
        command(foreign, "git", "add", ".")
        command(foreign, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                "commit", "-qm", "Synthetic migration failure")
        result = command(foreign, "./stand", "up", check=False)
        assert result.returncode != 0 and status(foreign)["health"] == "unavailable"
        project = status(foreign)["project"]
        logs = command(foreign, "docker", "logs", project + "-migrate-1")
        assert "division by zero" in logs.stderr
        print("PASS: one slot, repeat, foreign stop rejected, restart, failed migration")
    finally:
        for root in roots:
            if status(root).get("owned"):
                command(root, "./stand", "clean")
