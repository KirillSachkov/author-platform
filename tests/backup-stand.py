"""Rehearse a backup on two disposable full stands, using controlled providers."""
import argparse
from datetime import date
import json
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
parser = argparse.ArgumentParser()
parser.add_argument("--browser", action="store_true", help="снять экран отдельной headless-сессией agent-browser")
args = parser.parse_args()
proof = root / ".evidence" / ("stand-" + revision)
proof.mkdir(parents=True, exist_ok=True)
env = {k:v for k,v in os.environ.items() if not k.startswith("STAND_")}

def run(*cmd, cwd=root):
    return subprocess.check_output(cmd, cwd=cwd, env=env, text=True).strip()

with tempfile.TemporaryDirectory() as scratch:
    private = Path(scratch)
    bundle = private / "point"
    exchange = private / "fixture.json"
    env["STAND_KINESCOPE_CONFIG_FILE"] = str(private / "video.env")
    env["PLAYBACK_TEST_IDS"] = run("python3", "tests/video-playback-stand.py", "--prepare-profile", private / "video.env")
    env["STAND_BANK_CONFIG_FILE"] = str(private / "bank.env")
    run("python3", "tests/commerce-profile.py", private / "bank.env")
    for phase in ("seed", "restore"):
        checkout = private / phase
        run("git", "clone", "-q", "--no-local", root, checkout)
        run("git", "checkout", "-q", "--detach", revision, cwd=checkout)
        if phase == "restore":
            del env["STAND_BANK_CONFIG_FILE"]
        action = ["up"] if phase == "seed" else ["restore", "--bundle", bundle]
        try:
            status = json.loads(run("./stand", *action, cwd=checkout))
            assert status["owned"] and status["revision"] == revision
            if phase == "restore":
                assert source != status["project"]
                internal = run("docker", "network", "inspect", status["project"]+"_default", "--format", "{{.Internal}}")
                assert internal == "true"
                run("./stand", "stop", cwd=checkout)
                status = json.loads(run("./stand", "up", cwd=checkout))
            run("python3", "tests/backup-journey.py", phase, exchange, cwd=checkout)
            if phase == "seed":
                source = status["project"]
                manifest = json.loads(run("./stand", "backup", "--bundle", bundle, cwd=checkout))
                assert manifest == json.loads(run("python3", "tools/backup.py", bundle, cwd=checkout))
            else:
                backlog = json.loads(run("./stand", "reconcile", cwd=checkout))
                assert backlog == [], backlog
                run("python3", "tests/stand-smoke.py", "--evidence", proof, cwd=checkout)
                if args.browser:
                    session = run("agent-browser", "session", "id", "--scope", "worktree", "--prefix", "issue43")
                    browser = ["agent-browser", "--namespace", "kirill-agents", "--session", session]
                    try:
                        run(*browser, "open", status["url"])
                        snapshot = run(*browser, "snapshot")
                        assert "Пробный урок" in snapshot and revision in snapshot
                        run(*browser, "screenshot", proof / "restored-home.png")
                    finally:
                        run(*browser, "close")
        finally:
            run("./stand", "clean", cwd=checkout)

actual = ("В новом проекте после рестарта покупатель вошёл по почте, увидел выданный заказ и открыл урок. "
          "Байты тетради совпали. Управляемый Kinescope подтвердил запись, callback выдал разрешение. "
          "При 404 сверка показала ошибку доступности. После прохода обработчика остались одна попытка и один платёж, "
          "в новой почте нет письма о покупке, рассылка доставлена один раз, очередь пуста.")
reference = proof.relative_to(root / ".evidence") / "recovery.json"
(proof / "recovery.json").write_text(json.dumps(dict(revision=revision, provider="controlled", actual=actual,
    backup=manifest, reconciliation=backlog), ensure_ascii=False, indent=2))
registry = root / ".evidence/feature-checks/43.json"
registry.parent.mkdir(parents=True, exist_ok=True)
record = json.loads(registry.read_text()) if registry.exists() else {"evidence":[], "ownerAcceptance":[]}
record["evidence"] = [e for e in record["evidence"] if (e["revision"],e["provider"]) != (revision,"controlled")]
record["evidence"].append(dict(revision=revision, result="passed", date=date.today().isoformat(),
                               provider="controlled", reference=str(reference), actual=actual))
with tempfile.NamedTemporaryFile(mode="w", dir=registry.parent, delete=False) as temp:
    json.dump(record,temp,ensure_ascii=False,indent=2)
Path(temp.name).chmod(0o644)
Path(temp.name).replace(registry)
print(actual)
