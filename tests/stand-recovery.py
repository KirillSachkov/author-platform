"""Exercise controller recovery with disposable receipts and controlled Docker/HTTP replies."""
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

STAND = Path(__file__).resolve().parents[1] / "stand"


class StandRecovery(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.root = self.home / "checkout"
        self.root.mkdir()
        self.git("init", "-q")
        shutil.copy(STAND, self.root / "stand")
        self.git("add", "stand")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test",
                 "commit", "-qm", "synthetic")
        self.revision = self.git("rev-parse", "HEAD")
        project = "ap-0123456789abcdef"
        self.directory = self.home / ".local/state/author-platform"
        self.snapshot = self.directory / project / self.revision
        self.snapshot.mkdir(parents=True)
        (self.snapshot / "compose.yaml").touch()
        (self.root / ".git/author-platform-worktree-id").write_text("synthetic")
        self.state = dict(project=project, daemon="fixture", worktree=str(self.root),
                          identity=[self.root.stat().st_dev, self.root.stat().st_ino, "synthetic"],
                          password="fixture", owner="fixture", revision=self.revision,
                          snapshot=str(self.snapshot), since="2026-01-01")
        self.lease = self.directory / "full.json"
        self.lease.write_text(json.dumps(self.state))
        services = [dict(Service=name, Health="healthy") for name in
                    ("api", "postgres", "telegram", "web", "worker")]
        services.append(dict(Service="migrate", State="exited", ExitCode=0))
        docker = self.home / "docker"
        docker.write_text("#!/bin/sh\n" + """case "$*" in
          info*) echo fixture ;;
          *'ps --all --format json') echo 'SERVICES' ;;
          *'config --services') echo 'api postgres telegram web worker migrate' | tr ' ' '\n'
            if grep -q mailpit compose.yaml; then echo mailpit; fi ;;
          *'port web 8080') echo '127.0.0.1:8080' ;;
          *'exec -T api node -e '*'scenario-web-port'*' 8080') ;;
          'image inspect '*) exit 1 ;;
          'ps --filter '*|'ps -aq '*|'volume ls '*|'network ls '*|*'down --volumes'|*' down') ;;
          *) exit 99 ;;
        esac
        """.replace("SERVICES", json.dumps(services)))
        docker.chmod(0o700)
        self.enterContext(patch.dict(os.environ, {
            "PATH": str(self.home) + os.pathsep + os.environ["PATH"],
            "XDG_STATE_HOME": str(self.home / "old-xdg"),
        }))
        with patch("pwd.getpwuid", return_value=SimpleNamespace(pw_dir=str(self.home))):
            self.run_stand = runpy.run_path(str(self.root / "stand"))["run"]

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def test_restore_requires_a_new_project_even_for_its_owner(self):
        with self.assertRaisesRegex(SystemExit, "новый проект"):
            self.run_stand("restore", bundle=self.home / "backup")
        self.assertTrue(self.lease.exists())

    def test_interrupted_restore_resumes_before_reporting_ready(self):
        (self.root / "compose.yaml").touch()
        self.git("add", "compose.yaml")
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.test", "commit", "-qm", "compose")
        self.revision = self.git("rev-parse", "HEAD")
        self.enterContext(patch.object(sys, "path", [str(STAND.parent), *sys.path]))
        self.lease.unlink()
        bundle = self.home / "point"
        bundle.mkdir()
        files = {}
        for name in ("database.dump", "objects.tar"):
            (bundle / name).write_bytes(name.encode())
            files[name] = hashlib.sha256(name.encode()).hexdigest()
        (bundle / "backup.json").write_text(json.dumps(dict(
            format=1, revision=self.revision, files=files, created="2026-01-01T00:00:00+00:00")))
        database = []
        objects = []
        published_ports = []
        def compose(state, *args, **kwargs):
            if "exec" in args and "api" in args and "node" in args:
                published_ports.append(args[-1])
            elif "pg_restore" in args:
                if database and "--clean" not in args:
                    raise AssertionError("database already contains the restored schema")
                database[:] = [kwargs["stdin"].read()]
            elif "tar" in args:
                if not objects:
                    objects.append(b"partial")
                    raise InterruptedError("controller killed after database commit")
                objects[:] = [kwargs["stdin"].read()]
            elif "ps" in args:
                return json.dumps([dict(Service="web", Health="healthy"),
                                   dict(Service="migrate", State="exited", ExitCode=0)])
            elif "--services" in args:
                return "web"
            elif "port" in args:
                return "127.0.0.1:8080"
            elif "--wait-timeout" in args:
                self.assertEqual(objects, [b"objects.tar"])
        with patch.dict(self.run_stand.__globals__, compose=compose, available_mib=lambda: 8192,
                        urlopen=lambda *a, **kw: io.BytesIO(json.dumps({"revision": self.revision}).encode())):
            with self.assertRaises(InterruptedError):
                self.run_stand("restore", bundle=bundle)
            self.assertNotEqual(self.run_stand("status")["health"], "ready")
            self.assertEqual(self.run_stand("up")["health"], "ready")
            self.assertEqual(database, [b"database.dump"])
            self.assertEqual(objects, [b"objects.tar"])
            objects.append(b"post-restore")
            published_ports.clear()  # The controller stopped before recording the public port.
            self.assertEqual(self.run_stand("restore", bundle=bundle)["health"], "ready")
            self.assertIn(b"post-restore", objects)
            self.assertEqual(published_ports, ["8080"])

    def test_saved_release_options_must_be_boolean(self):
        for field in ("release", "transferred"):
            self.lease.write_text(json.dumps(dict(self.state, **{field: "false"})))
            with self.assertRaisesRegex(SystemExit, "Некорректная квитанция"):
                self.run_stand("status")

    def test_mailpit_required_by_snapshot_must_be_healthy(self):
        (self.snapshot / "compose.yaml").write_text("services:\n  mailpit:\n    image: mailpit\n")
        with patch.dict(self.run_stand.__globals__, urlopen=lambda *a, **kw:
                        io.BytesIO(json.dumps({"revision": self.revision}).encode())):
            status = self.run_stand("status")
        self.assertEqual(status["health"], "unavailable")
        self.assertEqual(status["services"]["mailpit"], "absent")

    def test_insufficient_machine_memory_refuses_build_before_reserving(self):
        with patch.dict(self.run_stand.__globals__, available_mib=lambda: 256):
            with self.assertRaisesRegex(SystemExit, "256 МиБ"):
                self.run_stand("up", light=True)
            budget = self.run_stand("budget")
        self.assertEqual(budget["availableMiB"], 256)
        self.assertEqual(budget["slots"]["full"]["owner"], "fixture")
        self.assertIsNone(budget["slots"]["light"])
        self.assertFalse(budget["busy"])
        self.assertEqual(list(self.directory.glob("lp-*")), [])

    def test_finish_verifies_process_exit_and_preserves_foreign_instance(self):
        foreign = dict(self.state, project="lp-0123456789abcdef",
                       snapshot=str(self.directory / "lp-0123456789abcdef" / self.revision), worktree=str(self.home / "foreign"), light=True)
        other = self.directory / "light.json"
        other.write_text(json.dumps(foreign))
        docker = self.home / "docker"
        shim = docker.read_text()
        docker.write_text(shim.replace("info*)", "'ps -aq '*) echo remaining ;;\n          info*)"))
        failed = self.run_stand("finish")
        self.assertEqual(failed["full"]["health"], "failed")
        self.assertIn("контейнер", failed["full"]["reason"])
        self.assertTrue(self.lease.exists())
        docker.write_text(shim)
        result = self.run_stand("finish")
        self.assertEqual(result["full"]["health"], "stopped")
        self.assertEqual(result["light"]["health"], "foreign")
        self.assertFalse(self.lease.exists())
        self.assertEqual(json.loads(other.read_text()), foreign)

    def live_project(self, mode, project=None, directory=None):
        docker = self.home / "docker"
        row = json.dumps([project or self.state["project"], str(directory or self.snapshot), mode])
        docker.write_text(docker.read_text().replace("info*)",
            f"'ps --filter label=com.docker.compose.project --format '*) echo '{row}' ;;\n          info*)"))

    def test_previous_full_stand_without_mode_label_blocks_duplicate(self):
        self.lease.unlink()
        self.live_project("")
        with self.assertRaisesRegex(SystemExit, "без согласованной квитанции"):
            self.run_stand("up")
        self.assertFalse(self.lease.exists())
        self.assertTrue(self.snapshot.is_dir())

    def test_incomplete_or_misdirected_recovery_receipt_is_preserved(self):
        self.lease.unlink()
        self.live_project("full")
        path = self.directory / (self.state["project"] + ".json")
        for record in (dict(self.state, snapshot=str(self.home / "unrelated")),
                       {key: val for key, val in self.state.items() if key != "identity"}):
            with self.subTest():
                path.write_text(json.dumps(record))
                with self.assertRaisesRegex(SystemExit, "квитанци"):
                    self.run_stand("clean")
                self.assertFalse(self.lease.exists())
                self.assertTrue(self.snapshot.is_dir())

    def test_missing_lease_is_rebuilt_from_live_project_and_durable_receipt(self):
        self.lease.rename(self.directory / (self.state["project"] + ".json"))
        self.live_project("full")
        with patch.dict(self.run_stand.__globals__, urlopen=lambda *a, **kw:
                        io.BytesIO(json.dumps({"revision": self.revision}).encode())):
            self.assertEqual(self.run_stand("up")["health"], "ready")
        self.assertEqual(json.loads(self.lease.read_text())["project"], "ap-0123456789abcdef")

    def test_finish_recovers_own_files_after_interrupted_snapshot(self):
        def interrupt(revision, directory):
            directory.with_suffix(".tmp").mkdir(parents=True)
            raise KeyboardInterrupt

        with patch.dict(self.run_stand.__globals__, snapshot=interrupt, available_mib=lambda: 8192):
            with self.assertRaises(KeyboardInterrupt):
                self.run_stand("up", light=True)
        result = self.run_stand("finish")
        self.assertEqual([result[m]["health"] for m in ("full", "light")], ["stopped", "stopped"])
        self.assertEqual(list(self.directory.glob("lp-*")), [])
        self.assertFalse(self.snapshot.exists())

    def test_finish_cleans_owned_full_when_light_has_no_receipt(self):
        self.live_project("light", "lp-123456789abcdef0")
        result = self.run_stand("finish")
        self.assertEqual(result["light"]["health"], "failed")
        self.assertIn("без согласованной квитанции", result["light"]["reason"])
        self.assertEqual(result["full"]["health"], "stopped")
        self.assertFalse(self.lease.exists())
        self.assertFalse(self.snapshot.exists())

    def test_exited_foreign_containers_release_capacity_and_keep_data(self):
        foreign = dict(self.state, worktree=str(self.home / "other"))
        self.lease.write_text(json.dumps(foreign))
        docker = self.home / "docker"
        docker.write_text(docker.read_text().replace("info*)",
            "'ps -aq '*) echo exited ;;\n          'ps -q '*) ;;\n          info*)"))
        with patch.dict(self.run_stand.__globals__, available_mib=lambda: 100):
            with self.assertRaisesRegex(SystemExit, "100 МиБ"):
                self.run_stand("up")
        self.assertFalse(self.lease.exists())
        self.assertEqual(json.loads((self.directory / (foreign["project"] + ".json")).read_text()), foreign)
        self.assertTrue(self.snapshot.exists())

    def test_full_receipt_cannot_select_an_unregistered_state_root(self):
        foreign = self.home / "other" / "author-platform" / self.state["project"] / self.revision
        foreign.mkdir(parents=True)
        marker = foreign / "preserve.txt"
        marker.write_text("synthetic")
        self.lease.write_text(json.dumps(dict(self.state, snapshot=str(foreign))))
        result = self.run_stand("finish")
        self.assertEqual(result["full"]["health"], "failed")
        self.assertEqual(marker.read_text(), "synthetic")

    def test_broken_light_records_do_not_prevent_full_cleanup(self):
        for filename in ("light.json", "lp-0123456789abcdef.json"):
            with self.subTest(filename=filename):
                self.snapshot.mkdir(parents=True, exist_ok=True)
                self.lease.write_text(json.dumps(self.state))
                invalid = self.directory / filename
                invalid.write_text("{}")
                result = self.run_stand("finish")
                self.assertIn("квитанци", result["light"]["reason"])
                self.assertEqual(result["full"]["health"], "stopped")
                self.assertFalse(self.lease.exists())
                self.assertTrue(invalid.exists())
                invalid.unlink()

    def test_failed_initial_light_build_cleans_only_the_new_project(self):
        docker = self.home / "docker"
        docker.write_text(docker.read_text().replace("info*)",
            "*'config --quiet') ;;\n          *'build api') exit 23 ;;\n          info*)"))
        with patch.dict(self.run_stand.__globals__, available_mib=lambda: 8192):
            with self.assertRaises(subprocess.CalledProcessError) as failure:
                self.run_stand("up", light=True)
        self.assertEqual(failure.exception.returncode, 23)
        self.assertFalse((self.directory / "light.json").exists())
        self.assertEqual(list(self.directory.glob("lp-*")), [])
        self.assertTrue(self.snapshot.is_dir())

    def test_failed_initial_full_migration_releases_slot_and_reports_only_sqlstate(self):
        self.lease.unlink()
        docker = self.home / "docker"
        docker.write_text(docker.read_text().replace("info*)", """
          *'config --quiet'|*'build api telegram') ;;
          *'120 web') exit 23 ;;
          *'logs --no-color --no-log-prefix --tail 40 migrate')
            echo 'psql:/source/broken.sql:1: ERROR:  22012: private-detail' ;;
          info*)"""))
        with patch.dict(self.run_stand.__globals__, available_mib=lambda: 8192):
            with tempfile.TemporaryFile(mode="w+") as diagnostic, patch("sys.stderr", diagnostic):
                with self.assertRaises(subprocess.CalledProcessError) as failure:
                    self.run_stand("up")
                diagnostic.seek(0)
                message = diagnostic.read()
        self.assertEqual(failure.exception.returncode, 23)
        self.assertEqual(self.run_stand("status")["health"], "stopped")
        self.assertEqual(list(self.directory.glob("ap-*")), [self.snapshot.parent])
        self.assertIn("SQLSTATE 22012", message)
        self.assertNotIn("private-detail", message)

    def test_heavy_verification_holds_machine_slot_between_builds(self):
        with (self.directory / "heavy.lock").open("a") as running:
            fcntl.flock(running, fcntl.LOCK_EX)
            holder = dict(owner="synthetic-verifier", worktree="other", revision=self.revision,
                          token="active")
            (self.directory / "heavy.json").write_text(json.dumps(holder))
            budget = self.run_stand("budget")
            self.assertTrue(budget["heavyBusy"])
            self.assertEqual(budget["heavyOwner"]["owner"], "synthetic-verifier")
            with self.assertRaisesRegex(SystemExit, "synthetic-verifier"):
                self.run_stand("heavy", command=["false"])
        self.assertFalse(self.run_stand("budget")["heavyBusy"])
        self.assertEqual(self.run_stand("heavy", command=["true"]), 0)

    def test_abandoned_build_child_blocks_next_heavy_command(self):
        with (self.directory / "controller.lock").open("a") as building:
            fcntl.flock(building, fcntl.LOCK_EX)
            with self.assertRaisesRegex(SystemExit, "Слот занят"):
                self.run_stand("heavy", command=["true"])

    def test_light_status_detects_extra_running_service(self):
        light = dict(self.state, project="lp-0123456789abcdef", light=True)
        directory = self.directory / light["project"] / self.revision
        shutil.copytree(self.snapshot, directory)
        docker = self.home / "docker"
        docker.write_text(docker.read_text().replace("info*)",
            "'ps --filter label=com.docker.compose.project=lp-'*) printf 'web\\napi\\npostgres\\nworker\\n' ;;\n          info*)"))
        light["snapshot"] = str(directory)
        (self.directory / "light.json").write_text(json.dumps(light))
        with patch.dict(self.run_stand.__globals__, urlopen=lambda *a, **kw:
                        io.BytesIO(json.dumps({"revision": self.revision}).encode())):
            status = self.run_stand("status", light=True)
        self.assertEqual(status["health"], "unavailable")
        self.assertIn("worker", status["reason"])

    def test_light_slot_is_independent_of_full_stand(self):
        self.assertEqual(self.run_stand("status", light=True)["health"], "stopped")
        self.run_stand("clean", light=True)
        self.assertTrue(self.lease.exists())
        self.assertTrue(self.snapshot.exists())

    def test_malformed_http_is_unavailable_with_reason(self):
        for body in (b'{"revision":[]}', b'{"revision":null}', b'[]', b'{'):
            with self.subTest(body=body), patch.dict(
                self.run_stand.__globals__, urlopen=lambda *a, **kw: io.BytesIO(body)
            ):
                status = self.run_stand("status")
                self.assertEqual(status["health"], "unavailable")
                self.assertTrue(status["reason"])

    def test_stop_adopts_saved_owner_receipt_from_legacy_xdg(self):
        legacy = Path(os.environ["XDG_STATE_HOME"]) / "author-platform"
        legacy.mkdir(parents=True)
        self.lease.unlink()
        old_snapshot = legacy / self.state["project"] / self.revision
        self.snapshot.parent.rename(old_snapshot.parent)
        self.state["snapshot"] = str(old_snapshot)
        name = self.state["project"] + ".json"
        (legacy / name).write_text(json.dumps(self.state))
        self.run_stand("stop")
        self.assertEqual(json.loads((self.directory / name).read_text()), self.state)
        self.assertFalse((legacy / name).exists())
        with patch.dict(os.environ, XDG_STATE_HOME=str(self.home / "other-xdg")):
            self.run_stand("clean")
        self.assertFalse(old_snapshot.parent.exists())

    def test_legacy_receipt_without_identity_preserves_data(self):
        del self.state["identity"]
        self.lease.write_text(json.dumps(self.state))
        for action in ("clean", "up"):
            with self.assertRaisesRegex(SystemExit, "идентификатор"):
                self.run_stand(action)
        self.assertTrue(self.snapshot.exists())
        self.assertTrue(self.lease.exists())
        parked = self.directory / (self.state["project"] + ".json")
        self.lease.rename(parked)
        with self.assertRaisesRegex(SystemExit, "идентификатор"):
            self.run_stand("up")
        self.assertTrue(parked.exists())

    def test_clean_resumes_after_snapshot_removal(self):
        shutil.rmtree(self.snapshot.parent)
        self.assertEqual(self.run_stand("clean")["health"], "stopped")
        self.assertFalse(self.lease.exists())


if __name__ == "__main__":
    unittest.main()
