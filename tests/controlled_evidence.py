"""Persist the successful controlled stand run at the exact built revision."""

from datetime import datetime, timezone
import json
from pathlib import Path

from cabinet_fixture import revision


def report_passed(issue, filename, checks, *, channel="automatic"):
    report = Path(".evidence") / ("stand-" + revision) / filename
    report.parent.mkdir(parents=True, exist_ok=True)
    actual = " ".join(checks)
    assert 0 < len(actual) <= 1000
    assert channel in ("automatic", "browser")
    run = dict(revision=revision, result="passed", provider="controlled")
    report.write_text(
        json.dumps(
            dict(
                **run,
                checks=checks,
                limitations="Только синтетические данные, без рассылок и настоящих платежей.",
            ),
            ensure_ascii=False,
            indent=2,
        )
    )
    entry = Path(f".evidence/feature-checks/{issue}.json")
    entry.parent.mkdir(parents=True, exist_ok=True)
    result = dict(
        **run,
        date=datetime.now(timezone.utc).date().isoformat(),
        actual=actual,
        channel=channel,
        reference=report.name,
    )
    history = json.loads(entry.read_text()) if entry.exists() else dict(ownerAcceptance=[])
    history.setdefault("evidence", []).append(result)
    entry.write_text(json.dumps(history, ensure_ascii=False, indent=2))
    print(json.dumps(dict(**run, checks=len(checks))))
