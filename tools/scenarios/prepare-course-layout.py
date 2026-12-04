"""Populate the owned light stand for the course layout walkthrough."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[2]
state = json.loads(subprocess.check_output([root / "stand", "status", "--light"], cwd=root))
if not (state.get("owned") and state.get("health") == "ready" and Path(state["worktree"]) == root):
    raise SystemExit("Требуется готовый лёгкий стенд этой рабочей копии.")
project = state["project"]
# Write before publishing the attachment. Keep an existing file on retry.
subprocess.run(["docker", "exec", project + "-api-1", "node", "-e", """
const fs = require('node:fs');
const dir = (process.env.MATERIAL_OBJECT_ROOT || '/var/lib/material-objects') + '/00000106-0000-4000-8000-000000000015';
fs.mkdirSync(dir, {recursive:true});
try {
  fs.writeFileSync(dir+'/00000106-0000-4000-8000-000000000099','Место:\\nВремя:\\nЧто слышно:\\n', {flag:'wx'});
} catch(e) { if(e.code !== 'EEXIST') throw e; }
"""], check=True)
with Path(__file__).with_name("course-layout.psql").open() as source:
    subprocess.run(["docker", "exec", "-i", project + "-postgres-1", "psql", "-Xq",
                    "-v", "ON_ERROR_STOP=1", "-U", "platform"], stdin=source, check=True)
print(state["url"], "layout-buyer@example.test", state["mailboxUrl"])
