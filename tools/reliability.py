"""Offsite backup, recovery drill and watchdog. No application credentials here."""

import argparse
import fcntl
import hashlib
import http.client
import sys
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

import backup
import reliability_vault as points
from reliability_vault import age, read, require, write

LIMIT = 900


def read_probe(adapter, author_bot=None):
    try:
        reading = adapter("probe")
    except (OSError, subprocess.SubprocessError, ValueError, RecursionError):
        # Transport and malformed JSON both leave the independent watchdog operational.
        return {}
    if not isinstance(reading, dict):
        return {}
    bot = reading.get("botId")
    if type(bot) is not int or bot <= 0:
        return {}
    # A confirmed identity conflict blocks all delivery even if the remaining fields are invalid.
    if author_bot is not None:
        require(bot == author_bot)
    return reading


class Watch:
    def __init__(self, vault, adapter, host, clock=lambda: datetime.now(timezone.utc)):
        require(vault.is_dir() and vault.stat().st_uid == os.getuid() and not vault.stat().st_mode & 0o077)
        self.vault, self.adapter, self.host, self.clock = vault, adapter, host, clock

    def capture(self):
        probe = self.adapter("probe")
        require(re.fullmatch("[a-f0-9]{64}", probe["host"]) and probe["host"] != self.host)
        with tempfile.TemporaryDirectory(dir=self.vault) as scratch:
            point = Path(scratch) / "point"
            record = self.adapter("snapshot", point)
            manifest = backup.inspect(point)
            require(manifest["revision"] == probe["revision"])
            stamp = points.recorded_at(record)
            require(age(self.clock(), stamp) <= LIMIT)
            key = points.key_for(stamp)
            previous = self.vault / "latest"
            if previous.exists():
                require(key > points.selected(previous).name)
            points.save_receipt(point, record, manifest)
            if not (self.vault / "started").exists() and not previous.exists() and not any(
                re.fullmatch(points.POINT_KEY, p.name) or p.name.startswith("daily-") for p in self.vault.iterdir()
            ):
                write(self.vault / "started", stamp)
            point.rename(self.vault / key)
            write(self.vault / "latest", key)
            day = self.vault / ("daily-" + key[:10])
            if not day.exists():
                write(day, key)
            points.expire(self.vault, self.clock())
            return record

    def daily_copies(self, today=None):
        now = self.clock().astimezone(timezone.utc)
        return points.daily_copies(self.vault, now, today or now.date())

    def drill(self):
        start = self.clock()
        point = points.selected(self.vault / "latest")
        receipt = points.read_receipt(point)
        points.verify_point(point, receipt)
        actual = self.adapter("restore", point)
        require(
            actual.get("isolated") is True and actual["fingerprints"] == receipt["record"]["fingerprints"]
        )
        stamp = actual["recordedAt"]
        require(stamp == receipt["record"]["recordedAt"])
        loss = age(start, stamp)
        require(loss <= LIMIT)
        result = dict(restoredAt=self.clock().isoformat(), restoredRecord=stamp, lossSeconds=loss)
        write(self.vault / "drill.json", dict(revision=receipt["manifest"]["revision"], **result))
        return result

    def monitor(self, send, reading=None):
        now = self.clock()
        alerts = self.vault / "alerts.json"
        last = read(alerts) if alerts.exists() else {}
        try:
            probe = read_probe(self.adapter) if reading is None else reading
            require(re.fullmatch("[a-f0-9]{40}", probe["revision"]))
            require(re.fullmatch("[a-f0-9]{64}", probe["host"]))
            require(isinstance(probe["checks"], dict))
            checks = probe["checks"].copy()
            require(set(checks) == set(LABELS) and all(v is None or type(v) is bool for v in checks.values()))
            revision = probe["revision"]
            mode = probe.get("botMode")
            require(mode in ("controlled", "external", None))
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
            checks = dict.fromkeys(LABELS) | dict(site=False, critical=False)
            mode = None
            revision = last.get("revision", "0" * 40)

        report = dict(
            checkedAt=now.isoformat(),
            revision=revision,
            checks=checks,
            botMode=mode,
            recordedAt=None,
            restoredAt=None,
            restoredRecord=None,
            lossSeconds=None,
            dailyCopies=0,
        )
        try:
            latest = points.selected(self.vault / "latest")
            receipt = points.read_receipt(latest)
            record = receipt["record"]
            report["recordedAt"] = record["recordedAt"]
            drill = read(self.vault / "drill.json")
            require(receipt["manifest"]["revision"] == revision == drill.pop("revision"))
            report.update(drill)
            day = points.utc(record["recordedAt"]).date()
            report["dailyCopies"] = self.daily_copies(day)
            days = (day - points.utc(read(self.vault / "started")).date()).days + 1
            require(days >= 1)
            require(
                age(now, record["recordedAt"]) <= LIMIT
                and age(now, drill["restoredAt"]) <= 86400
                and 0 <= drill["lossSeconds"] <= LIMIT
                and report["dailyCopies"] == min(days, points.DAYS)
                and not any((self.vault / (job + ".failed")).exists() for job in ("capture", "drill"))
            )
            points.verify_point(latest, receipt)
            checks["backup"] = checks["backup"] is not False
        except points.DAMAGED:
            checks["backup"] = False

        failed = {key for key, ok in checks.items() if ok is False}
        notified = set(last.get("notified", []))
        pending = set(last.get("pending", [])) | (failed - notified)
        healthy = {key for key, ok in checks.items() if ok is True}
        recovered = (pending | notified) & healthy
        if pending or recovered:
            body = ["Версия " + revision[:12]]
            if pending:
                body.append("Сбой – " + ", ".join(LABELS[key] for key in sorted(pending)))
            if recovered:
                body.append("Восстановлено – " + ", ".join(LABELS[key] for key in sorted(recovered)))
            if send("\n".join(body)) is True:
                notified = (notified | pending) - recovered
                pending.clear()
        telegram = (
            "pending"
            if pending or notified & healthy
            else ("confirmed" if notified or last.get("telegram") else "idle")
        )
        write(
            alerts,
            dict(
                revision=revision,
                pending=sorted(pending),
                notified=sorted(notified),
                telegram=telegram != "idle",
            ),
        )
        report["telegram"] = telegram
        write(self.vault / "report.json", report)
        require(self.adapter("report", report)["ok"] is True)
        return report


LABELS = dict(
    site="сайт",
    bot="авторский бот",
    payments="платежи",
    access="права",
    mail="почта",
    video="видео",
    backup="резервные копии",
    disk="диск",
    critical="критическая ошибка",
)


def telegram(
    token, chat_id, author_bot, connect=lambda: http.client.HTTPSConnection("api.telegram.org", timeout=8)
):
    require(
        re.fullmatch(r"[1-9][0-9]*:[A-Za-z0-9_-]{30,}", token)
        and int(token.split(":")[0]) != author_bot
        and author_bot > 0
        and chat_id != 0
    )

    def send(text):
        connection = connect()
        try:
            connection.request(
                "POST",
                "/bot" + token + "/sendMessage",
                json.dumps(dict(chat_id=chat_id, text=text)),
                {"Content-Type": "application/json"},
            )
            response = connection.getresponse()
            data = json.loads(response.read(65536))
            return (
                response.status == 200
                and data["ok"] is True
                and data["result"]["chat"]["id"] == chat_id
                and type(data["result"]["message_id"]) is int
                and data["result"]["message_id"] > 0
            )
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError):
            return False
        finally:
            connection.close()

    return send


def transport(adapter):
    def call(action, payload=None):
        args = [str(adapter), action]
        if action in ("snapshot", "restore"):
            args.append(str(payload))
        output = subprocess.check_output(
            args,
            text=True,
            timeout={"snapshot": 240, "restore": 600}.get(action, 30),
            input=json.dumps(payload) if action == "report" else None,
            env={
                k: v
                for k, v in os.environ.items()
                if k not in ("RELIABILITY_BOT_TOKEN", "RELIABILITY_CHAT_ID")
            },
        )
        return json.loads(output)

    return call


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("job", choices=("capture", "drill", "monitor"))
    parser.add_argument("adapter", type=Path)
    parser.add_argument("vault", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    adapter = transport(args.adapter.resolve(strict=True))
    notify = None
    if args.job == "monitor":
        author_bot = int(os.environ["RELIABILITY_AUTHOR_BOT_ID"])
        reading = read_probe(adapter, author_bot)
        notify = telegram(
            os.environ["RELIABILITY_BOT_TOKEN"], int(os.environ["RELIABILITY_CHAT_ID"]), author_bot
        )
    try:
        watch = open_vault(args.vault, adapter)
        lock = (watch.vault / (args.job + ".lock")).open("a")
    except (OSError, ValueError, subprocess.SubprocessError):
        if notify is not None:
            notify("Сбой – хранилище резервных копий недоступно или не прошло проверку защиты")
        raise
    vault = watch.vault
    with lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if notify is not None:
            report = watch.monitor(notify, reading)
            print(json.dumps(report))
            if report["telegram"] == "pending" or False in report["checks"].values():
                sys.exit(1)
        else:
            failed = vault / (args.job + ".failed")
            try:
                watch.capture() if args.job == "capture" else watch.drill()
            except Exception:
                failed.touch()
                raise
            failed.unlink(missing_ok=True)


def open_vault(path, adapter):
    vault = path.resolve(strict=True)
    require(
        subprocess.check_output(["findmnt", "-no", "FSTYPE", "-T", vault], text=True, timeout=5).strip()
        in ("ext4", "xfs")
    )
    device = subprocess.check_output(["findmnt", "-no", "SOURCE", "-T", vault], text=True, timeout=5).strip()
    require(
        "crypt" in subprocess.check_output(["lsblk", "-sno", "TYPE", device], text=True, timeout=5).split()
    )
    host = hashlib.sha256(Path("/etc/machine-id").read_bytes()).hexdigest()
    return Watch(vault, adapter, host)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit("Ошибка проверки – " + type(error).__name__)
