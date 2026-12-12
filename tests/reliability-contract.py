"""Exercise the offsite operations with synthetic transport and Telegram replies."""

from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from reliability import Watch, telegram


class Reliability(unittest.TestCase):
    def setUp(self):
        self.vault = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.now = datetime(2025, 1, 1, tzinfo=timezone.utc)
        self.revision = "a" * 40
        self.checks = dict(
            site=True,
            bot=True,
            payments=True,
            access=True,
            mail=True,
            video=True,
            backup=True,
            disk=True,
            critical=True,
        )
        self.probe = dict(revision=self.revision, host="c" * 64, checks=self.checks, botId=43)
        self.watch = Watch(self.vault, self.adapter, "b" * 64, lambda: self.now)
        self.restored = {}

    def adapter(self, action, point=None):
        if action == "probe":
            return self.probe
        if action == "snapshot":
            point.mkdir()
            files = {}
            for name in ("database.dump", "objects.tar", "sources.tar"):
                (point / name).write_bytes(name.encode())
                files[name] = hashlib.sha256(name.encode()).hexdigest()
            files.pop("sources.tar")
            (point / "backup.json").write_text(
                json.dumps(dict(revision=self.revision, format=1, created=self.now.isoformat(), files=files))
            )
            self.sample = dict(
                recordedAt=self.now.isoformat(),
                fingerprints=dict.fromkeys(
                    ["materials", "orders", "payments", "purchases", "rights", "objects", "sources"], "e" * 64
                ),
            )
            return self.sample
        if action == "restore":
            return dict(self.sample, isolated=True) | self.restored
        if action == "report":
            self.report = point
            return dict(ok=True)
        raise AssertionError(action)

    def test_loss_measured_from_restored_database_and_not_archive_time(self):
        self.watch.capture()
        self.now += timedelta(minutes=15)
        self.assertEqual(self.watch.drill()["lossSeconds"], 900)
        self.now += timedelta(microseconds=1)
        with self.assertRaises(ValueError):
            self.watch.drill()
        self.watch.capture()
        self.restored["recordedAt"] = (self.now - timedelta(days=1)).isoformat()
        with self.assertRaises(ValueError):
            self.watch.drill()

    def test_calendar_keeps_one_daily_full_copy_and_detects_a_gap(self):
        for _ in range(31):
            self.watch.capture()
            self.now += timedelta(minutes=5)
            self.watch.capture()
            self.now += timedelta(days=1, minutes=-5)
        self.now -= timedelta(minutes=1)
        self.assertEqual(self.watch.daily_copies(), 30)
        self.now += timedelta(days=1)
        self.assertEqual(self.watch.daily_copies(), 29)
        self.probe["host"] = "b" * 64
        with self.assertRaises(ValueError):
            self.watch.capture()

    def test_corruption_and_wrong_rights_never_pass_a_drill(self):
        self.watch.capture()
        self.restored["fingerprints"] = self.sample["fingerprints"] | dict(rights="f" * 64)
        with self.assertRaises(ValueError):
            self.watch.drill()
        self.restored.clear()
        for name in ("sources.tar", "objects.tar", "database.dump"):
            path = self.vault / json.loads((self.vault / "latest").read_text()) / name
            original = path.read_bytes()
            path.write_bytes(b"partial")
            with self.assertRaises(ValueError):
                self.watch.drill()
            path.write_bytes(original)

    def test_independent_telegram_reports_each_incident_until_confirmed(self):
        self.watch.capture()
        self.watch.drill()
        messages = []

        class ControlledTelegram:
            status = 200

            def request(self, method, path, body, headers):
                assert path.startswith("/bot112:") and path.endswith("/sendMessage")
                payload = json.loads(body)
                assert payload["chat_id"] == 431
                messages.append(payload["text"])

            def getresponse(self):
                return self

            def read(self, limit):
                return b'{"ok":true,"result":{"chat":{"id":431},"message_id":112}}'

            def close(self):
                pass

        send = telegram("112:" + "t" * 35, 431, 43, ControlledTelegram)
        for key, label in (
            ("site", "сайт"),
            ("bot", "бот"),
            ("payments", "платежи"),
            ("access", "права"),
            ("mail", "почта"),
            ("video", "видео"),
            ("backup", "копии"),
            ("disk", "диск"),
            ("critical", "критическая ошибка"),
        ):
            messages.clear()
            self.checks[key] = False
            self.watch.monitor(lambda _: False)
            self.assertEqual(self.report["telegram"], "pending")
            self.watch.monitor(send)
            self.watch.monitor(send)
            self.assertEqual(len(messages), 1)
            self.assertIn(label, messages[0])
            self.assertEqual(self.report["telegram"], "confirmed")
            self.checks[key] = True
            self.watch.monitor(send)
        self.now += timedelta(seconds=901)
        self.watch.monitor(send)
        self.assertFalse(self.report["checks"]["backup"])
        self.assertIn("копии", messages[-1])

    def test_total_outage_does_not_depend_on_site_or_bot(self):
        self.watch.capture()
        self.watch.drill()
        self.watch.monitor(lambda _: True)
        self.watch.adapter = lambda *_: (_ for _ in ()).throw(OSError())
        messages = []
        with self.assertRaises(OSError):
            self.watch.monitor(messages.append)
        self.assertIn("сайт", messages[0])

    def test_delivery_requires_independent_bot_and_owner_chat_receipt(self):
        replies = []

        class Connection:
            def request(self, method, path, body, headers):
                assert path.startswith("/bot112:") and path.endswith("/sendMessage")
                assert method == "POST" and json.loads(body)["chat_id"] == 431

            def getresponse(self):
                return self

            status = 200

            def read(self, limit):
                return json.dumps(replies.pop(0)).encode()

            def close(self):
                pass

        token = "112:" + "t" * 35
        with self.assertRaises(ValueError):
            telegram(token, 431, 112, Connection)
        notify = telegram(token, 431, 43, Connection)
        replies.extend(
            [
                dict(ok=False),
                dict(ok=True, result=dict(chat=dict(id=14), message_id=1)),
                dict(ok=True, result=dict(chat=dict(id=431), message_id=1)),
            ]
        )
        self.assertFalse(notify("Сбой"))
        self.assertFalse(notify("Сбой"))
        self.assertTrue(notify("Сбой"))

    def test_isolated_archive_cannot_follow_links_or_omit_referenced_objects(self):
        import tarfile
        from reliability_source import inventory

        file = self.vault / "test.tar"
        original = self.vault / "source"
        original.write_text("exercise")
        with tarfile.open(file, "w") as archive:
            archive.add(original, "lesson/a")
        inventory(file, ["lesson/a"])
        with self.assertRaises(ValueError):
            inventory(file, ["lesson/b"])
        with tarfile.open(file, "a") as archive:
            link = tarfile.TarInfo("shortcut")
            link.type = tarfile.SYMTYPE
            link.linkname = "/etc/passwd"
            archive.addfile(link)
        with self.assertRaises(ValueError):
            inventory(file, [])

    def test_only_verified_points_and_conclusive_recovery_are_healthy(self):
        messages = []

        def send(message):
            messages.append(message)
            return True

        self.checks["backup"] = None
        self.watch.capture()
        self.assertFalse(self.watch.monitor(send)["checks"]["backup"])
        self.watch.drill()
        self.assertTrue(self.watch.monitor(send)["checks"]["backup"])
        self.checks["bot"] = False
        self.watch.monitor(send)
        self.checks["bot"] = None
        messages.clear()
        self.watch.monitor(send)
        self.assertEqual(messages, [])
        (self.vault / json.loads((self.vault / "latest").read_text()) / "database.dump").write_bytes(b"bad")
        self.assertFalse(self.watch.monitor(send)["checks"]["backup"])

    def test_rollover_is_not_a_gap_and_previous_revision_is_not_evidence(self):
        self.now += timedelta(hours=23, minutes=59)
        self.watch.capture()
        self.watch.drill()
        self.now += timedelta(minutes=2)
        self.assertTrue(self.watch.monitor(lambda _: True)["checks"]["backup"])
        self.probe["revision"] = "d" * 40
        self.assertFalse(self.watch.monitor(lambda _: True)["checks"]["backup"])

    def test_gateway_failure_reaches_the_site_signal(self):
        from reliability_source import probe
        from unittest.mock import patch

        with patch.dict("os.environ", RELIABILITY_AUTHOR_BOT_ID="43"):
            state = dict(
                services=dict(web="healthy", api="healthy", postgres="healthy", ingress="unhealthy"),
                health="unavailable",
                mailMode="local",
                telegramMode="controlled",
                revision=self.revision,
            )

            def docker(argv, **kwargs):
                if "df" in argv:
                    return "disk 0 0 2000000 1% /"
                return b"{}"

            with patch("subprocess.check_output", side_effect=docker):
                self.assertFalse(probe(state, "lp-test")["checks"]["site"])


if __name__ == "__main__":
    unittest.main()
