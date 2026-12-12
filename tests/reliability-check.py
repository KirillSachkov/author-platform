"""Run under ./stand heavy in a clean, dedicated worktree."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import sys


def run(*args, **kwargs):
    return subprocess.check_output(args, text=True, **kwargs).strip()


revision = run("git", "rev-parse", "HEAD")
with tempfile.TemporaryDirectory() as work:
    bank = Path(work) / "bank.env"
    checkout = Path(work) / "synthetic"
    run("git", "clone", "-q", "--no-local", ".", checkout)
    assert run("git", "rev-parse", "HEAD", cwd=checkout) == revision
    run("python3", "tests/commerce-profile.py", bank, cwd=checkout)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("STAND_", "RELIABILITY_"))}
    env.update(STAND_BANK_CONFIG_FILE=str(bank), TEST_LIGHT_STAND="1")
    proof = Path(".evidence") / ("stand-" + revision)
    proof.mkdir(parents=True, exist_ok=True)
    if "--browser" in sys.argv:
        env["RELIABILITY_BROWSER"] = str(proof.resolve())
    try:
        status = json.loads(run("./stand", "up", "--light", env=env, cwd=checkout))
        assert status["owned"] and status["health"] == "ready"
        result = run("python3", "tests/reliability-stand.py", env=env, cwd=checkout)
        (proof / "reliability.json").write_text(result)
        print(result)
    finally:
        subprocess.run(["./stand", "clean", "--light"], env=env, cwd=checkout, check=True)
