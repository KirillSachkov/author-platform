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
        moved = Path(scratch) / "original-owner"
        owner.rename(moved)
        try:
            command(".", "git", "clone", "--quiet", "--local", ".", str(owner))
            assert not status(owner)["owned"]
            assert "Слот занят" in command(owner, "./stand", "clean", check=False).stderr
        finally:
            import shutil
            shutil.rmtree(owner)
            moved.rename(owner)
        assert not status(foreign)["owned"]
        assert "Слот занят" in command(foreign, "./stand", "stop", check=False).stderr
        repeated = json.loads(command(owner, "./stand", "up").stdout)
        assert repeated["project"] == before["project"] and repeated["url"] == before["url"]
        # A failed next build must leave the previously served revision visible.
        dockerfile = owner / "Dockerfile"
        dockerfile.write_text("FROM missing-nonexistent-stage AS application\nINVALID BUILD INSTRUCTION\n")
        command(owner, "git", "add", "Dockerfile")
        command(owner, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                "commit", "-qm", "Synthetic build failure")
        assert command(owner, "./stand", "up", check=False).returncode != 0
        after_failure = status(owner)
        assert after_failure["health"] == "ready" and after_failure["revision"] == before["revision"]
        (owner / "compose.yaml").write_text("services: [\n")
        command(owner, "git", "add", "compose.yaml")
        command(owner, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                "commit", "-qm", "Synthetic invalid Compose input")
        assert command(owner, "./stand", "up", check=False).returncode != 0
        assert status(owner)["revision"] == before["revision"] and status(owner)["health"] == "ready"
        command(owner, "git", "reset", "--hard", before["revision"])
        command(owner, "./stand", "stop")
        restarted = json.loads(command(owner, "./stand", "up").stdout)
        assert restarted["project"] == before["project"]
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
        # Reserve with a build failure before any container exists, then lose that worktree.
        dockerfile = owner / "Dockerfile"
        dockerfile.write_text("INVALID instruction\n")
        command(owner, "git", "add", "Dockerfile")
        command(owner, "git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                "commit", "-qm", "Synthetic failure before creating containers")
        assert command(owner, "./stand", "up", check=False).returncode != 0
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
        command(foreign, "./stand", "clean")
        command(owner, "./stand", "clean")
        print("PASS: one slot, repeat, foreign stop rejected, restart, failed migration")
    finally:
        if "moved" in locals() and moved.exists() and not owner.exists():
            moved.rename(owner)
        for root in roots:
            outcome = status(root)
            if outcome.get("owned") or outcome["health"] == "stopped":
                command(root, "./stand", "clean")
