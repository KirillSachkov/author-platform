"""Refuse a deployment unless every check of the revision, the image and the host agrees. GitHub, ssh and registry are fake."""
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import unittest

from deploy_fixture import FAKE_GH, install

ROOT = Path(__file__).resolve().parents[1]
IDENTITY = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test"]
SERVICES = ["api", "web", "worker", "telegram", "bridge"]

FAKE_SSH = """#!{python}
import json, os, shlex, sys
from pathlib import Path
world = Path(os.environ["WORLD"])
script, request = map(int, shlex.split(sys.argv[-1])[-2:])
body = sys.stdin.buffer.read(script + request)
order = json.loads(body[script:])
order["payload"] = len(sys.stdin.buffer.read())
with (world / "orders").open("a") as log:
    log.write(json.dumps(order) + "\\n")
if order["action"] == "facts":
    print((world / "facts.json").read_text())
sys.exit(json.loads((world / "exits.json").read_text()).get(order["action"], 0))
"""


class DeployContract(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.world = self.home / "world"
        (self.world / "artifacts").mkdir(parents=True)
        self.env = dict(os.environ, HOME=str(self.home), WORLD=str(self.world), GIT_CONFIG_GLOBAL=os.devnull,
                        PATH=install(self.home / "bin", ssh=FAKE_SSH, gh=FAKE_GH))
        self.env.pop("AUTHOR_DEPLOY_CONFIG_FILE", None)
        self.root = self.home / "checkout"
        self.root.mkdir()
        self.git("init", "-q", "-b", "main")
        (self.root / "tools").mkdir()
        for name in ("deploy.py", "deploy_migrations.py", "deploy_server.py", "release.py", "release_bundle.py"):
            if (ROOT / "tools" / name).exists():
                shutil.copy(ROOT / "tools" / name, self.root / "tools")
        self.old = self.commit("Прежняя версия", "001-first.sql")
        self.new = self.commit("Новый экран", "002-second.sql")
        subprocess.run(["git", "clone", "-q", "--bare", str(self.root), str(self.home / "origin.git")], check=True)
        self.git("remote", "add", "origin", str(self.home / "origin.git"))
        self.manifest = json.dumps({"schemaVersion": 2, "manifests": []}).encode()
        self.digest = "sha256:" + hashlib.sha256(self.manifest).hexdigest()
        self.registry = self.enterContext(registry(self))
        self.published = {self.new: self.manifest}
        self.settings(image=self.registry)
        self.put("runs", [self.finished(self.new)])
        self.put("attested", {self.digest[7:]: self.new})
        self.put("exits", {})
        self.facts = dict(busy=False, problems=[], migrations=["stand/migrations/001-first.sql"], current=None,
                          previous=None, operation=None, downtime=None, image=False,
                          services={name: dict(revision=self.old, running=True) for name in SERVICES})
        self.put("facts", self.facts)

    def git(self, *args):
        return subprocess.run(["git", *IDENTITY, *args], cwd=self.root, env=self.env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, message, migration):
        path = self.root / "apps/server/modules/stand/migrations" / migration
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("SELECT 1;\n")
        self.git("add", ".")
        self.git("commit", "-qm", message)
        return self.git("rev-parse", "HEAD")

    def put(self, name, value):
        (self.world / (name + ".json")).write_text(json.dumps(value))

    def settings(self, mode=0o600, **change):
        path = self.home / ".config/author-platform/deploy.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"ssh": "example-host", "directory": "/srv/example",
                                    "origin": "https://example.test", **change}))
        path.chmod(mode)
        return path

    @staticmethod
    def finished(sha, conclusion="success", status="completed", number=7):
        return dict(databaseId=number, headSha=sha, status=status, conclusion=conclusion)

    def deploy(self, *args, **env):
        (self.world / "orders").write_text("")
        run = subprocess.run([sys.executable, "tools/deploy.py", *args], cwd=self.root, env={**self.env, **env},
                             capture_output=True, text=True, timeout=60)
        orders = [json.loads(line) for line in (self.world / "orders").read_text().splitlines()]
        return run, orders

    def refused(self, reason, *args, **env):
        for action in ("plan", "apply"):
            run, orders = self.deploy(action, *args, **env)
            text = run.stdout + run.stderr
            self.assertNotEqual(run.returncode, 0, text)
            self.assertRegex(text, reason)
            self.assertNotIn("Traceback", text)
            self.assertLessEqual({order["action"] for order in orders}, {"facts"}, "Отказ не должен менять сервер")

    def test_plan_reads_and_explains_the_change(self):
        for args in ((), ("plan",), ("plan", self.new)):
            run, orders = self.deploy(*args)
            self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
            self.assertEqual({order["action"] for order in orders}, {"facts"})
            for expected in ("Новый экран", "stand/migrations/002-second.sql", self.old[:8], self.new[:8], self.digest, "остой"):
                self.assertIn(expected, run.stdout)
            self.assertNotIn("001-first.sql", run.stdout)
            self.assertNotIn("example-host", run.stdout + run.stderr)

    def test_apply_sends_the_verified_digest_and_the_versions_it_saw(self):
        run, orders = self.deploy("apply")
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        order = orders[-1]
        self.assertEqual((order["action"], order["revision"], order["digest"], order["image"], order["payload"]),
                         ("apply", self.new, self.digest, self.registry, 0))
        self.assertEqual(order["before"], dict.fromkeys(SERVICES, self.old))
        self.put("exits", {"apply": 1})
        self.assertEqual(self.deploy("apply")[0].returncode, 1)
        self.put("exits", {"apply": 255})
        run, _ = self.deploy("apply")
        self.assertRegex(run.stdout + run.stderr, "(?s)Связь.*status")

    def test_revision_must_be_on_main(self):
        self.git("checkout", "-qb", "side")
        side = self.commit("Чужая ветка", "003-side.sql")
        self.refused("main", side)
        self.refused("main", "f" * 40)
        self.refused("SHA", self.new[:8])

    def test_harness_must_have_succeeded_for_this_push(self):
        for runs, reason in (([], "Harness"), ([self.finished(self.new, "failure")], "Harness"),
                             ([self.finished(self.new, "", "in_progress")], "Harness"),
                             ([self.finished(self.old)], "Harness"),
                             ([self.finished(self.new, number=7), self.finished(self.new, "cancelled", number=9)], "Harness")):
            with self.subTest(runs=runs):
                self.put("runs", runs)
                self.refused(reason)
        (self.world / "runs.json").write_text("")
        self.refused("Harness")

    def test_image_must_exist_and_carry_our_attestation(self):
        self.put("attested", {})
        self.refused("подпись|аттестац")
        self.put("attested", {self.digest[7:]: self.old})
        self.refused("подпись|аттестац")
        self.put("attested", {self.digest[7:]: self.new})
        self.published.clear()
        self.refused("[Оо]браз")

    def test_every_running_version_must_precede_the_target(self):
        self.git("checkout", "-qb", "side")
        side = self.commit("Ручная сборка", "003-side.sql")
        for revision in (side, "e" * 40, None):
            with self.subTest(revision=revision):
                self.facts["services"]["worker"]["revision"] = revision
                self.put("facts", self.facts)
                self.refused("worker", self.new)

    def test_host_state_must_be_known(self):
        for change, reason in ((dict(problems=["Мало места на диске"]), "Мало места"), (dict(busy=True), "уже идёт"),
                               (dict(migrations=["stand/migrations/999-foreign.sql"]), "999-foreign.sql")):
            with self.subTest(change=change):
                self.put("facts", {**self.facts, **change})
                self.refused(reason)
        self.put("facts", self.facts)
        self.put("exits", {"facts": 255})
        self.refused("сервер")

    def test_unfinished_release_is_resolved_first(self):
        self.put("facts", {**self.facts, "operation": dict(kind="apply", phase="migrating", revision=self.new)})
        run, orders = self.deploy("plan")
        self.assertIn("незаверш", (run.stdout + run.stderr).lower())
        self.assertEqual({order["action"] for order in orders}, {"facts"})
        self.put("exits", {"resolve": 1})
        run, orders = self.deploy("apply")
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual([order["action"] for order in orders], ["facts", "resolve"])

    def test_private_settings_stay_private(self):
        path = self.settings(mode=0o644)
        self.refused("0600")
        path.unlink()
        self.refused("deploy.json")
        self.settings()
        inside = self.root / "deploy.json"
        shutil.copy(path, inside)
        inside.chmod(0o600)
        self.refused("вне рабочей копии", AUTHOR_DEPLOY_CONFIG_FILE=str(inside))
        for change in (dict(ssh="-oProxyCommand=evil"), dict(directory="relative"), dict(origin="http://example.test"),
                       dict(extra="x"), dict(ssh=None), dict(image="-evil")):
            with self.subTest(change=change):
                self.settings(**change)
                self.refused("[Нн]астройк")

    def test_status_survives_a_container_replaced_while_it_is_read(self):
        host = runpy.run_path(str(ROOT / "tools/deploy_server.py"))["Host"](str(self.home), "https://example.test")
        host._config = dict(name="example", services={})
        replies = iter([(0, b"old\n"), (1, b"[]"), (0, b"new\n"),
                        (0, json.dumps([dict(Id="new", Config=dict(Labels={"com.docker.compose.service": "api"}))]).encode())])

        def run(*command, check=True, **_):
            code, text = next(replies)
            self.assertTrue(code == 0 or not check, command)
            return subprocess.CompletedProcess(command, code, text, b"No such object: old")

        host.run = run
        self.assertEqual(host.containers()["api"]["Id"], "new")

    def release(self, message="Изменить базу", **migrations):
        """Put migrations into main as one checked commit. A keyword names the file: _003_x is 003-x.sql."""
        for name, sql in migrations.items():
            path = self.root / "apps/server/modules/stand/migrations" / (name.strip("_").replace("_", "-") + ".sql")
            path.write_text(sql)
        self.git("add", ".")
        self.git("commit", "-qm", message, "--allow-empty")
        self.git("push", "-q", "origin", "HEAD:refs/heads/main")
        sha = self.git("rev-parse", "HEAD")
        self.published[sha] = self.manifest
        self.put("runs", [self.finished(sha)])
        self.put("attested", {self.digest[7:]: sha})
        return sha

    def test_dangerous_migration_stops_the_release(self):
        self.release(_003_retire="-- DROP TABLE stand.commented;\nDROP TABLE stand.old_runs;\nALTER TABLE stand.samples\n"
                                 "  RENAME COLUMN title TO name;\n")
        self.refused(r"(?s)003-retire\.sql.*строка 2: .*DROP TABLE stand\.old_runs.*"
                     r"строка 4: .*stand\.samples RENAME COLUMN title TO name.*rollback.*Отказ: .*003-retire\.sql.*--allow-migration")
        self.assertNotIn("commented", self.deploy("plan")[0].stdout)

    def test_the_owner_chooses_what_happens_to_new_writes(self):
        choice = "Выбери rollback --keep-data или rollback --restore-data"
        self.put("facts", {**self.facts, "operation": dict(kind="apply", phase="migrating", revision=self.new, choice=choice)})
        for command in ("plan", "apply", "rollback"):
            run, orders = self.deploy(command)
            self.assertNotEqual(run.returncode, 0)
            self.assertIn(choice, run.stdout + run.stderr)
            self.assertEqual({order["action"] for order in orders}, {"facts"})
        run, _ = self.deploy("status")
        self.assertEqual(run.returncode, 0)
        self.assertIn(choice, run.stdout)
        for flag, data in (("--keep-data", "keep"), ("--restore-data", "restore")):
            run, orders = self.deploy("rollback", flag)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual((orders[-1]["action"], orders[-1]["data"]), ("resolve", data))
            self.assertNotEqual(self.deploy("apply", flag)[0].returncode, 0)
        self.assertNotEqual(self.deploy("rollback", "--keep-data", "--restore-data")[0].returncode, 0)
        self.put("facts", {**self.facts, "previous": dict(id="a", revision=self.old, digest=None)})
        run, orders = self.deploy("rollback", "--restore-data")
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual({order["action"] for order in orders}, {"facts"})

    def test_full_disk_does_not_keep_the_old_version_stopped(self):
        module = runpy.run_path(str(ROOT / "tools/deploy_server.py"))
        host = module["Host"](str(self.home), "https://example.test")
        host._config = dict(name="example", services={name: dict(image=name + ":hand") for name in SERVICES})
        services = {name: dict(imageId=name, environment="x") for name in SERVICES}
        for name in ("old", "new"):
            (host.releases / name).mkdir(parents=True)
            (host.releases / name / "record.json").write_text(json.dumps(dict(id=name, digest=None, image=None, services=services, previous=None)))
        (host.releases / "new/database.dump.partial").write_bytes(b"cut")
        (host.releases / "state.json").write_text(json.dumps(dict(current="old", operation=dict(
            kind="apply", to="new", phase="closed", healthy=True, processes={}, **{"from": "old"}))))

        def full(*_):
            raise OSError(28, "No space left on device")

        started = []
        host.go_back.__func__.__globals__["save"] = full
        host.run = lambda *command, **_: subprocess.CompletedProcess(command, 0, command[-1].removesuffix(":hand").encode(), b"")
        host.start, host.check = lambda names: started.extend(names), lambda *_, **__: None
        with self.assertRaisesRegex(module["Failure"], "[Мм]ест"):
            host.go_back()
        self.assertEqual(set(started), set(SERVICES))
        self.assertFalse((host.releases / "new/database.dump.partial").exists())

    def private_image(self):
        """An OCI archive as `./stand export` writes it: the application among other images."""
        blobs = {}

        def blob(raw):
            digest = hashlib.sha256(raw).hexdigest()
            blobs[digest] = raw
            return dict(digest="sha256:" + digest, size=len(raw))

        def image(content):
            manifest = json.dumps(dict(schemaVersion=2, mediaType="application/vnd.oci.image.manifest.v1+json",
                                       config=blob(content + b" config"), layers=[blob(content + b" layer")])).encode()
            index = json.dumps(dict(schemaVersion=2, mediaType="application/vnd.oci.image.index.v1+json",
                                    manifests=[dict(blob(manifest), mediaType="application/vnd.oci.image.manifest.v1+json")])).encode()
            return index, dict(blob(index), mediaType="application/vnd.oci.image.index.v1+json")

        manifest, application = image(b"application")
        _, database = image(b"postgres")
        refs = {"application": "docker.io/library/ap-test-application@" + application["digest"],
                "postgres": "docker.io/library/postgres@" + database["digest"]}
        entries = [dict(entry, annotations={"io.containerd.image.name": refs[name]})
                   for name, entry in (("application", application), ("postgres", database))]
        bundle = self.world / "artifacts" / ("bundle-" + self.new)
        bundle.mkdir()
        with tarfile.open(bundle / "images.tar", "w") as archive:
            for name, raw in [("oci-layout", b'{"imageLayoutVersion":"1.0.0"}'),
                              ("index.json", json.dumps(dict(schemaVersion=2, mediaType="application/vnd.oci.image.index.v1+json",
                                                             manifests=sorted(entries, key=lambda e: e["annotations"]["io.containerd.image.name"]))).encode()),
                              *(("blobs/sha256/" + digest, raw) for digest, raw in blobs.items())]:
                member = tarfile.TarInfo(name)
                member.size = len(raw)
                archive.addfile(member, io.BytesIO(raw))
        images = {name: refs["application"] for name in ("api", "web", "worker", "telegram", "ingress")}
        images.update({name: refs["postgres"] for name in ("postgres", "migrate", "mailpit")})
        (bundle / "release.json").write_text(json.dumps(dict(
            manifest=dict(revision=self.new, images=images), platform="linux/amd64", sourceSha256="0" * 64,
            imagesSha256=hashlib.sha256((bundle / "images.tar").read_bytes()).hexdigest())))
        receipt = self.world / "artifacts" / ("image-" + self.new)
        receipt.mkdir()
        (receipt / "manifest.json").write_bytes(manifest)
        self.put("attested", {application["digest"][7:]: self.new})
        self.published.clear()
        return application["digest"], bundle

    def test_private_package_goes_through_ssh_without_a_token(self):
        digest, bundle = self.private_image()
        run, orders = self.deploy("plan")
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertIn("ssh", run.stdout)
        run, orders = self.deploy("apply")
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertEqual([order["action"] for order in orders], ["facts", "load", "apply"])
        self.assertEqual({order["digest"] for order in orders[1:]}, {digest})
        self.assertGreater(orders[1]["payload"], 0)
        # Only the application travels.
        self.assertLess(orders[1]["payload"], (bundle / "images.tar").stat().st_size)
        self.put("facts", {**self.facts, "image": True})
        self.assertEqual([order["action"] for order in self.deploy("apply")[1]], ["facts", "apply"])
        self.put("facts", self.facts)
        with (bundle / "images.tar").open("ab") as damaged:
            damaged.write(b"\0" * 512)
        run, orders = self.deploy("apply")
        self.assertRegex(run.stdout + run.stderr, "[Кк]онтрольная сумма")
        self.assertEqual({order["action"] for order in orders}, {"facts"})

    def test_rollback_and_status_do_not_need_github(self):
        (self.world / "runs.json").unlink()
        previous = dict(id="a", revision=self.old, digest=None)
        self.put("facts", {**self.facts, "current": dict(id="b", revision=self.new, digest=self.digest), "previous": previous})
        run, orders = self.deploy("status")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn(self.new[:8], run.stdout)
        self.assertIn(self.old[:8], run.stdout)
        self.assertEqual({order["action"] for order in orders}, {"facts"})
        run, orders = self.deploy("rollback")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual([order["action"] for order in orders], ["facts", "rollback"])
        self.put("facts", self.facts)
        run, orders = self.deploy("rollback")
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual([order["action"] for order in orders], ["facts"])


@contextmanager
def registry(case):
    """The token exchange of a public registry. An unknown name is denied, as for a private package."""
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if self.path.startswith("/token"):
                return self.answer(200, b'{"token":"anonymous"}')
            if self.headers.get("Authorization") != "Bearer anonymous":
                host = "http://%s:%s" % self.server.server_address
                return self.answer(401, b"{}", {"WWW-Authenticate": f'Bearer realm="{host}/token",service="fixture",scope="repository:author-platform:pull"'})
            reference = self.path.rsplit("/", 1)[1]
            raw = case.published.get(reference) or next(
                (raw for raw in case.published.values() if "sha256:" + hashlib.sha256(raw).hexdigest() == reference), None)
            self.answer(200 if raw else 403, raw or b"{}")

        def answer(self, status, raw, headers=()):
            self.send_response(status)
            for name, value in dict(headers, **{"Content-Length": str(len(raw))}).items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(raw)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield "127.0.0.1:%s/author-platform" % server.server_address[1]
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
