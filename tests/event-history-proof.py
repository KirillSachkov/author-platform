"""Run the public journey and concurrency check, then attach their results to the build."""
from datetime import date
import json
from pathlib import Path
import subprocess
import sys

from cabinet_fixture import revision

tests = Path(__file__).parent
journey = json.loads(subprocess.check_output([sys.executable, tests / "event-history-stand.py"], text=True))
assert journey["revision"] == revision and journey["result"] == "PASS"
subprocess.run([sys.executable, tests / "event-cursor-stand.py"], check=True)
journey["concurrentCheckouts"] = "passed"
proof = Path(".evidence")
reference = f"stand-{revision}/events.json"
report = proof / reference
report.parent.mkdir(parents=True, exist_ok=True)
report.write_text(json.dumps(journey, ensure_ascii=False, indent=2))
registry = proof / "feature-checks/39.json"
registry.parent.mkdir(parents=True, exist_ok=True)
records = json.loads(registry.read_text()) if registry.exists() else {"evidence": [], "ownerAcceptance": []}
records["evidence"].append(dict(revision=revision, date=date.today().isoformat(), result="passed", provider="controlled",
    reference=reference, actual="Две покупки, один возврат, два источника и независимое чтение при конкурирующих транзакциях. "
    "Выдача, открытие урока и членство подтверждены по отдельности. Напоминание остановлено до отправки."))
temporary = registry.with_suffix(".tmp")
temporary.write_text(json.dumps(records, ensure_ascii=False, indent=2))
temporary.chmod(0o644)
temporary.replace(registry)
print(json.dumps(journey, ensure_ascii=False))
