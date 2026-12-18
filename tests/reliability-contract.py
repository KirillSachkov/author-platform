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


from reliability_fixture import controlled_telegram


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

    def test_damaged_daily_copy_is_reported_even_after_a_fresh_restore(self):
        for day in range(30):
            if day:
                self.now += timedelta(days=1)
            self.watch.capture()
        self.watch.drill()
        messages = []
        send = controlled_telegram(messages)
        key = json.loads((self.vault / "daily-2025-01-03").read_text())
        self.assertEqual(self.watch.monitor(send)["dailyCopies"], 30)
        self.assertEqual(messages, [])

        for name in ("database.dump", "objects.tar", "sources.tar", "backup.json", "receipt.json"):
            with self.subTest(name=name):
                path = self.vault / key / name
                original = path.read_bytes()
                path.write_bytes(original[: len(original) // 2])
                report = self.watch.monitor(lambda _: False)
                self.assertEqual(report["dailyCopies"], 29)
                self.assertFalse(report["checks"]["backup"])
                self.assertEqual(report["telegram"], "pending")
                self.watch.monitor(send)
                self.watch.monitor(send)
                self.assertEqual(len(messages), 1)
                self.assertIn("Сбой – резервные копии", messages[0])
                self.assertEqual(path.read_bytes(), original[: len(original) // 2])

                path.write_bytes(original)
                report = self.watch.monitor(send)
                self.assertEqual(report["dailyCopies"], 30)
                self.assertTrue(report["checks"]["backup"])
                self.assertEqual(len(messages), 2)
                self.assertIn("Восстановлено – резервные копии", messages[1])
                messages.clear()

    def test_calendar_rejects_misdated_or_ambiguous_points_without_deleting_them(self):
        self.watch.capture()
        day = self.vault / "daily-2025-01-01"
        key = json.loads(day.read_text())
        old = self.vault / key
        receipt = old / "receipt.json"
        raw = receipt.read_bytes()
        self.now += timedelta(days=1)
        self.watch.capture()
        self.watch.drill()
        self.assertEqual(self.watch.daily_copies(), 2)

        for change in ({"recordedAt": self.now.isoformat()}, {"fingerprints": {}}):
            altered = json.loads(raw)
            altered["record"].update(change)
            receipt.write_text(json.dumps(altered))
            self.assertEqual(self.watch.daily_copies(), 1)
        receipt.write_bytes(raw)

        other = self.vault / "copy"
        archive = old / "objects.tar"
        archive.rename(other)
        archive.symlink_to(other)
        self.assertEqual(self.watch.daily_copies(), 1)
        archive.unlink()
        other.rename(archive)
        self.assertEqual(self.watch.daily_copies(), 2)

        day.write_text(json.dumps(json.loads((self.vault / "latest").read_text())))
        self.now += timedelta(minutes=5)
        self.watch.capture()
        self.assertEqual(self.watch.daily_copies(), 1)
        self.assertEqual(receipt.read_bytes(), raw)
        day.write_text(json.dumps(key))
        receipt.write_text("{")
        self.now += timedelta(minutes=5)
        self.watch.capture()
        self.assertEqual(self.watch.daily_copies(), 1)
        self.assertEqual(receipt.read_text(), "{")
        receipt.write_bytes(raw)
        self.assertEqual(self.watch.daily_copies(), 2)

    def test_offsets_use_the_utc_day_of_the_database_mark(self):
        self.now = datetime.fromisoformat("2025-01-02T00:01:00+03:00")
        self.watch.capture()
        self.now = datetime.fromisoformat("2025-01-01T21:02:00+00:00")
        self.watch.drill()
        result = self.watch.monitor(lambda _: True)
        self.assertEqual(result["dailyCopies"], 1)
        self.assertTrue(result["checks"]["backup"])
        self.now = datetime.fromisoformat("2025-01-02T00:01:00+00:00")
        self.watch.capture()
        self.watch.drill()
        self.assertEqual(self.watch.daily_copies(), 2)
        (self.vault / "daily-2025-01-01").unlink()
        report = self.watch.monitor(lambda _: True)
        self.assertEqual(report["dailyCopies"], 1)
        self.assertFalse(report["checks"]["backup"])

    def test_repeat_monitor_reuses_only_unchanged_daily_checks_across_processes(self):
        import backup
        import os
        from unittest.mock import patch

        self.watch.capture()
        old = self.vault / json.loads((self.vault / "latest").read_text())
        self.now += timedelta(days=1)
        self.watch.capture()
        self.watch.drill()
        self.assertTrue(self.watch.monitor(lambda _: True)["checks"]["backup"])
        again = Watch(self.vault, self.adapter, "b" * 64, lambda: self.now)
        with patch.object(backup, "digest", wraps=backup.digest) as digest:
            report = again.monitor(lambda _: True)
            self.assertTrue(report["checks"]["backup"])
            self.assertFalse(any(call.args[0].parent == old for call in digest.call_args_list))

        archive = old / "sources.tar"
        original, stamp = archive.read_bytes(), archive.stat()
        archive.write_bytes(b"x" * len(original))
        os.utime(archive, ns=(stamp.st_atime_ns, stamp.st_mtime_ns))
        self.assertEqual(again.daily_copies(), 1)
        archive.write_bytes(original)
        self.assertEqual(again.daily_copies(), 2)

        self.now += timedelta(days=1)
        with patch.object(backup, "digest", wraps=backup.digest) as digest:
            self.assertEqual(again.daily_copies(), 2)
            digest.assert_any_call(archive)

    def test_change_during_an_integrity_check_is_not_confirmed(self):
        import backup
        from unittest.mock import patch

        self.watch.capture()
        path = self.vault / json.loads((self.vault / "latest").read_text()) / "database.dump"
        digest = backup.digest

        def interrupted(file):
            result = digest(file)
            if path == file:
                file.write_bytes(b"partial")
            return result

        with patch.object(backup, "digest", side_effect=interrupted):
            self.assertEqual(self.watch.daily_copies(), 0)
        self.assertEqual(self.watch.daily_copies(), 0)

    def test_bad_receipt_does_not_prevent_taking_the_next_snapshot(self):
        self.watch.capture()
        first = self.vault / json.loads((self.vault / "latest").read_text())
        (first / "receipt.json").write_text("{")
        self.now += timedelta(minutes=5)
        self.watch.capture()
        self.watch.drill()
        self.assertFalse(self.watch.monitor(lambda _: True)["checks"]["backup"])
        self.assertEqual((first / "receipt.json").read_text(), "{")

    def test_receipt_fingerprint_is_bound_to_the_captured_point(self):
        self.watch.capture()
        point = self.vault / json.loads((self.vault / "latest").read_text())
        receipt = point / "receipt.json"
        original = receipt.read_bytes()
        record = json.loads(original)
        record["record"]["fingerprints"]["rights"] = "0" + "e" * 63
        changed = json.dumps(record).encode()
        self.assertEqual(len(changed), len(original))
        receipt.write_bytes(changed)
        self.assertEqual(self.watch.daily_copies(), 0)
        receipt.write_bytes(original)
        self.assertEqual(self.watch.daily_copies(), 1)

    def test_daily_marker_must_select_the_first_point_even_within_one_day(self):
        self.watch.capture()
        self.now += timedelta(minutes=5)
        self.watch.capture()
        marker = self.vault / "daily-2025-01-01"
        marker.write_bytes((self.vault / "latest").read_bytes())
        self.assertEqual(self.watch.daily_copies(), 0)

    def test_failed_rotation_reuses_checks_until_the_intermediate_copy_changes(self):
        import backup
        from unittest.mock import patch

        self.watch.capture()
        self.now += timedelta(minutes=5)
        self.watch.capture()
        second = self.vault / json.loads((self.vault / "latest").read_text())
        archive = second / "sources.tar"
        original = archive.read_bytes()
        archive.write_bytes(b"partial")
        self.now += timedelta(hours=2)
        self.watch.capture()
        self.watch.daily_copies()
        self.now += timedelta(seconds=1)
        with patch.object(backup, "digest", wraps=backup.digest) as digest:
            self.watch.capture()
            self.assertFalse(any(call.args[0].parent == second for call in digest.call_args_list))
        self.assertTrue(second.is_dir())
        archive.write_bytes(original)
        self.now += timedelta(seconds=1)
        self.watch.capture()
        self.assertFalse(second.exists())

    def test_rotation_preserves_the_other_points_of_a_damaged_day(self):
        self.watch.capture()
        first = self.vault / json.loads((self.vault / "latest").read_text())
        self.now += timedelta(minutes=5)
        self.watch.capture()
        second = self.vault / json.loads((self.vault / "latest").read_text())
        self.assertEqual(self.watch.daily_copies(), 1)
        archive = first / "sources.tar"
        original = archive.read_bytes()
        archive.write_bytes(b"partial")
        self.now += timedelta(hours=2)
        self.watch.capture()
        self.assertTrue(second.is_dir())
        archive.write_bytes(original)
        receipt = first / "receipt.json"
        raw = receipt.read_bytes()
        receipt.write_text(json.dumps({"record": json.loads(raw)["record"]}))
        self.now += timedelta(days=31)
        self.watch.capture()
        self.assertTrue(first.is_dir())
        self.assertTrue(second.is_dir())
        receipt.write_bytes(raw)
        self.now += timedelta(minutes=5)
        self.watch.capture()
        self.assertFalse(first.exists())
        self.assertFalse(second.exists())

    def test_missing_start_never_resets_a_broken_calendar_to_healthy(self):
        self.watch.capture()
        first = self.vault / json.loads((self.vault / "latest").read_text())
        started = self.vault / "started"
        original = started.read_bytes()
        self.now += timedelta(days=1)
        self.watch.capture()
        self.watch.drill()
        (first / "sources.tar").write_bytes(b"partial")
        messages = []
        send = controlled_telegram(messages)
        self.assertFalse(self.watch.monitor(send)["checks"]["backup"])
        started.unlink()
        self.now += timedelta(minutes=5)
        self.watch.capture()
        self.assertFalse(self.watch.monitor(send)["checks"]["backup"])
        self.assertFalse(started.exists())
        self.assertEqual(len(messages), 1)
        started.write_bytes(original)
        self.assertFalse(self.watch.monitor(send)["checks"]["backup"])

    def test_unchanged_damage_is_not_rescanned_but_io_errors_are_retried(self):
        import backup
        from unittest.mock import patch

        self.watch.capture()
        point = self.vault / json.loads((self.vault / "latest").read_text())
        archive = point / "sources.tar"
        original = archive.read_bytes()
        archive.write_bytes(b"partial")
        self.assertEqual(self.watch.daily_copies(), 0)
        with patch.object(backup, "digest", wraps=backup.digest) as digest:
            self.assertEqual(self.watch.daily_copies(), 0)
            digest.assert_not_called()
        archive.write_bytes(original)
        with patch.object(backup, "digest", side_effect=OSError):
            self.assertEqual(self.watch.daily_copies(), 0)
        self.assertEqual(self.watch.daily_copies(), 1)

    def test_receipt_without_a_seal_remains_readable_only_for_legacy_points(self):
        self.watch.capture()
        point = self.vault / json.loads((self.vault / "latest").read_text())
        self.assertEqual(self.watch.daily_copies(), 1)
        marker = point / "receipt-sha256.json"
        marker.unlink()
        self.assertEqual(self.watch.daily_copies(), 0)
        receipt = point / "receipt.json"
        legacy = json.loads(receipt.read_text())
        legacy.pop("format")
        receipt.write_text(json.dumps(legacy))
        self.assertEqual(self.watch.daily_copies(), 1)
        self.assertEqual(self.watch.drill()["lossSeconds"], 0)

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

        send = controlled_telegram(messages)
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

    def test_monitor_reports_missing_vault_without_leaking_paths_or_using_author_bot(self):
        import os
        from reliability import main
        from unittest.mock import patch

        adapter = self.vault / "adapter"
        adapter.write_text('#!/bin/sh\ncat "$0.json"\n')
        adapter.chmod(0o700)
        replies = self.vault / "adapter.json"
        missing = self.vault / "private"
        with (
            patch.dict(
                os.environ,
                RELIABILITY_BOT_TOKEN="112:" + "t" * 35,
                RELIABILITY_CHAT_ID="431",
                RELIABILITY_AUTHOR_BOT_ID="43",
            ),
            patch.object(sys, "argv", ["test", "monitor", str(adapter), str(missing)]),
            patch("http.client.HTTPSConnection") as remote,
        ):
            for reading in (self.probe | dict(botId=112), dict(botId=99, checks=None)):
                replies.write_text(json.dumps(reading))
                with self.assertRaises(ValueError):
                    main()
                remote.assert_not_called()
            for raw in ("null", "[]", '{"botId":', '{"botId":false}', "{}"):
                replies.write_text(raw)
                with self.subTest(raw=raw), self.assertRaises(FileNotFoundError):
                    main()
                remote.return_value.request.assert_called_once()
                remote.reset_mock()
            replies.write_text(json.dumps(self.probe))
            remote.return_value.getresponse.return_value.read.return_value = b'{"ok":false}'
            with self.assertRaises(FileNotFoundError):
                main()
            request = remote.return_value.request
            request.assert_called_once()
            text = json.loads(request.call_args.args[2])["text"]
            self.assertIn("резерв", text)
            self.assertNotIn(str(self.vault), text)

    def test_invalid_probe_never_reports_healthy_or_suppresses_the_outage(self):
        from reliability import read_probe

        self.watch.capture()
        self.watch.drill()
        for bad in (
            None,
            [],
            {},
            {"botId": None},
            {"host": "bad"},
            {"revision": []},
            {"checks": list(self.checks.items())},
            {"checks": self.checks | {"mail": 1}},
            {"botMode": ["external"]},
        ):
            with self.subTest(bad=bad):
                messages = []
                send = controlled_telegram(messages)
                self.watch.monitor(send)
                messages.clear()
                response = self.probe | bad if bad else bad
                observed = read_probe(lambda _: response, 43)
                report = self.watch.monitor(send, observed)
                self.assertFalse(report["checks"]["site"])
                self.assertTrue(report["checks"]["backup"])
                self.assertIn("сайт", messages[0])

    def test_service_failures_reach_telegram_without_inventing_a_successful_https_check(self):
        from reliability_source import probe
        from unittest.mock import patch

        self.watch.capture()
        self.watch.drill()
        services = dict.fromkeys(
            ["api", "worker", "web", "telegram", "postgres", "ingress", "mailpit"], "healthy"
        )
        state = dict(
            services=services,
            health="ready",
            mailMode="local",
            telegramMode="controlled",
            revision=self.revision,
        )
        logs = b""
        usage = "19%"

        def docker(argv, **kwargs):
            if "df" in argv:
                return f"disk 0 0 2000000 {usage} /"
            if "logs" in argv:
                return logs
            return b'{"payments":true,"access":true,"mail":true,"video":true}'

        messages = []
        record = controlled_telegram(messages)
        with (
            patch.dict("os.environ", RELIABILITY_AUTHOR_BOT_ID="43"),
            patch("subprocess.check_output", side_effect=docker),
        ):

            def tick():
                self.probe = probe(state, "lp-test")
                return self.watch.monitor(record)["checks"]

            state["health"] = "unavailable"
            services["telegram"] = "exited"
            self.assertIsNone(tick()["site"])
            self.assertIn("авторский бот", messages[-1])
            services["ingress"] = "unhealthy"
            self.assertFalse(tick()["site"])
            self.assertIn("сайт", messages[-1])
            usage = "96%"
            self.assertFalse(tick()["disk"])
            self.assertIn("диск", messages[-1])
            logs = b"FATAL: incident"
            self.assertFalse(tick()["critical"])
            self.assertIn("критическая ошибка", messages[-1])
            (self.vault / "capture.failed").touch()
            self.assertFalse(tick()["backup"])
            self.assertIn("резервные копии", messages[-1])

    def test_external_identity_comes_from_the_installed_bot(self):
        from reliability_source import probe
        from unittest.mock import patch

        state = dict(
            services={},
            health="unavailable",
            mailMode="external",
            telegramMode="external",
            revision=self.revision,
        )
        with (
            patch.dict("os.environ", RELIABILITY_AUTHOR_BOT_ID="43"),
            patch("subprocess.check_output", return_value="112"),
        ):
            self.assertEqual(probe(state, "lp-test")["botId"], 112)


if __name__ == "__main__":
    unittest.main()
