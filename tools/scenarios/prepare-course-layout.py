"""Populate the owned light stand for the course layout walkthrough."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[2]
state = json.loads(subprocess.check_output([root / "stand", "status", "--light"], cwd=root))
if not (state.get("owned") and state.get("health") == "ready" and Path(state["worktree"]) == root):
    raise SystemExit("Требуется готовый лёгкий стенд этой рабочей копии.")
project = state["project"]
subprocess.run(["docker", "exec", project + "-api-1", "node", "--input-type=module", "-e",
                "import {prepareLayout} from './dist/apps/server/modules/stand/adapters/layout.js'; await prepareLayout()"],
               check=True)
print(state["url"], "layout-buyer@example.test", state["mailboxUrl"])
