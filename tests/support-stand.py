"""Collect revision-bound technical evidence from the public support scenarios."""
import json
from datetime import date
from pathlib import Path
import subprocess
import sys

from identity_fixture import status

for scenario in ("support-bank-stand.py", "support-recovery-stand.py", "support-list-stand.py"):
    subprocess.run([sys.executable, Path(__file__).with_name(scenario)], check=True)
revision = status["revision"]
reference = f"stand-{revision}/support.json"
entry = dict(revision=revision, date=date.today().isoformat(), result="passed", provider="controlled",
             actual="Проверены поиск и страницы в браузерном API и MCP, ограничения доступа, "
                    "состояния чеков, полный возврат и восстановление исходного кабинета.",
             reference=reference)
evidence = Path(".evidence")
report = evidence / reference
report.parent.mkdir(parents=True, exist_ok=True)
report.write_text(json.dumps(entry, ensure_ascii=False, indent=2))
registry = evidence / "feature-checks/37.json"
record = json.loads(registry.read_text()) if registry.exists() else {"evidence": [], "ownerAcceptance": []}
record["evidence"] = [e for e in record["evidence"] if e["revision"] != revision] + [entry]
temporary = registry.with_suffix(".tmp")
temporary.write_text(json.dumps(record, ensure_ascii=False, indent=2))
temporary.chmod(0o644)
temporary.replace(registry)
