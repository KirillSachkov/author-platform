"""Launch two disposable checkouts against the normal machine-wide controller."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import uuid
from urllib.request import urlopen

def environment(root):
    return dict(os.environ, XDG_STATE_HOME=str(root.parent / (root.name + "-xdg")))

def command(root, *args, check=True):
    return subprocess.run(args, cwd=root, env=environment(Path(root).resolve()),
                          capture_output=True, text=True, check=check)

def commit_fixture(root, file, content, description):
    (root / file).write_text(content)
    command(root, "git", "add", file)
    command(root, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
            "commit", "-qm", description)

def status(root):
    return json.loads(command(root, "./stand", "status").stdout)

def api(status):
    with urlopen(status["url"] + "/api/v1/stand", timeout=5) as response:
        return json.load(response)

def verify_light_race(roots, full):
    if json.loads(command(roots[0], "./stand", "status", "--light").stdout)["health"] != "stopped":
        raise SystemExit("Лёгкий слот занят")
    with tempfile.TemporaryDirectory() as logs:
        with (Path(logs) / "first").open("w+") as first, (Path(logs) / "second").open("w+") as second:
            processes = [subprocess.Popen(["./stand", "up", "--light"], cwd=root, env=environment(root),
                                          stdout=log, stderr=log) for root, log in zip(roots, (first, second))]
            codes = [process.wait() for process in processes]
            for log in (first, second):
                log.seek(0)
            transcripts = [log.read() for log in (first, second)]
            assert codes.count(0) == 1, [log[-1000:] for log in transcripts]
            winner = codes.index(0)
            assert "Слот занят" in transcripts[1 - winner], transcripts[1 - winner]
    owner, other = roots[winner], roots[1 - winner]
    light = json.loads(command(owner, "./stand", "status", "--light").stdout)
    assert light["owned"] and light["health"] == "ready"
    running = command(owner, "docker", "ps", "--filter", "label=com.docker.compose.project=" + light["project"],
                      "--format", '{{.Label "com.docker.compose.service"}}')
    assert sorted(running.stdout.splitlines()) == ["api", "postgres", "web"]
    assert light["url"] != full["url"] and light["project"] != full["project"]
    assert api(light) == api(full)
    denied = command(other, "./stand", "clean", "--light", check=False)
    assert denied.returncode and light["owner"] in denied.stderr
    marker = "synthetic-light"
    command(owner, "docker", "exec", light["project"] + "-postgres-1", "psql", "-v", "ON_ERROR_STOP=1",
            "-U", "platform", "-c", "UPDATE stand.samples SET title='synthetic-light' WHERE id=1")
    assert api(light)["sample"] == marker and api(full)["sample"] == "Пробный урок"
    command(owner, "./stand", "stop", "--light")
    restored = json.loads(command(owner, "./stand", "up", "--light").stdout)
    assert restored["project"] == light["project"] and api(restored)["sample"] == marker
    command(owner, "./stand", "clean", "--light")
    project_filter = "label=com.docker.compose.project=" + light["project"]
    for listing in (("ps", "-aq"), ("volume", "ls", "-q"), ("network", "ls", "-q")):
        assert not command(owner, "docker", *listing, "--filter", project_filter).stdout.strip()
    assert api(full)["sample"] == "Пробный урок"
    print("PASS: concurrent light admission, foreign cleanup denied, PostgreSQL isolation, verified stop")

with tempfile.TemporaryDirectory(prefix="platform-stand-test-") as scratch:
    roots = [Path(scratch) / name for name in ("first", "second")]
    for root in roots:
        command(".", "git", "clone", "--quiet", "--local", ".", str(root))
    if status(roots[0])["health"] != "stopped":
        raise SystemExit("Полный слот занят, проверка ожидает свободного стенда")
    try:
        # Write potentially large Compose logs to files to avoid pipe backpressure.
        with (Path(scratch) / "first.log").open("w+") as first, (Path(scratch) / "second.log").open("w+") as second:
            processes = [subprocess.Popen(["./stand", "up"], cwd=root, env=environment(root), stdout=log, stderr=log)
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
        verify_light_race(roots, before)
        moved = Path(scratch) / "original-owner"
        owner.rename(moved)
        try:
            command(".", "git", "clone", "--quiet", "--local", ".", str(owner))
            assert not status(owner)["owned"]
            assert "Слот занят" in command(owner, "./stand", "clean", check=False).stderr
        finally:
            shutil.rmtree(owner)
            moved.rename(owner)
        assert not status(foreign)["owned"]
        assert "Слот занят" in command(foreign, "./stand", "stop", check=False).stderr
        repeated = json.loads(command(owner, "./stand", "up").stdout)
        assert repeated["project"] == before["project"] and repeated["url"] == before["url"]
        # A failed next build must leave the previously served revision visible.
        commit_fixture(owner, "Dockerfile", "INVALID instruction\n", "Synthetic build failure")
        assert command(owner, "./stand", "up", check=False).returncode != 0
        after_failure = status(owner)
        assert after_failure["health"] == "ready" and after_failure["revision"] == before["revision"]
        commit_fixture(owner, "compose.yaml", "services: [\n", "Synthetic invalid Compose input")
        assert command(owner, "./stand", "up", check=False).returncode != 0
        assert status(owner)["revision"] == before["revision"] and status(owner)["health"] == "ready"
        command(owner, "git", "reset", "--hard", before["revision"])
        marker = "synthetic-" + uuid.uuid4().hex
        psql = ["docker", "exec", before["project"] + "-postgres-1",
                "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", "platform", "-d", "platform", "-c"]
        command(owner, *psql, f"INSERT INTO stand.samples VALUES (2, '{marker}')")
        command(owner, "./stand", "stop")
        restarted = json.loads(command(owner, "./stand", "up").stdout)
        assert restarted["project"] == before["project"]
        assert command(owner, *psql, "SELECT title FROM stand.samples WHERE id = 2").stdout.strip() == marker
        command(owner, "python3", "tests/stand-smoke.py")
        command(owner, "./stand", "stop")
        # Cleaning a parked project must leave the current full stand untouched.
        other = json.loads(command(foreign, "./stand", "up").stdout)
        command(owner, "./stand", "clean")
        assert command(owner, "docker", "volume", "inspect", before["project"] + "_data", check=False).returncode != 0
        for tag in ("application", "telegram"):
            assert command(owner, "docker", "image", "inspect", before["project"] + "-" + tag, check=False).returncode != 0
        assert status(foreign)["project"] == other["project"] and status(foreign)["health"] == "ready"
        command(foreign, "./stand", "clean")
        # A failed initial build releases capacity while the failed worktree still exists.
        commit_fixture(owner, "Dockerfile", "INVALID instruction\n", "Synthetic failure before containers")
        assert command(owner, "./stand", "up", check=False).returncode != 0
        commit_fixture(foreign, "apps/server/modules/stand/migrations/999-broken.sql",
                       "SELECT 1 / 0;\n", "Synthetic migration failure")
        result = command(foreign, "./stand", "up", check=False)
        assert result.returncode != 0 and status(foreign)["health"] == "unavailable"
        project = status(foreign)["project"]
        logs = command(foreign, "docker", "logs", project + "-migrate-1")
        assert "division by zero" in logs.stderr
        command(foreign, "./stand", "clean")
        command(owner, "./stand", "clean")
        print("PASS: one slot across XDG roots, repeat, foreign stop rejected, row survived restart, failed migration")
    finally:
        if "moved" in locals() and moved.exists() and not owner.exists():
            moved.rename(owner)
        for root in roots:
            command(root, "./stand", "finish")
