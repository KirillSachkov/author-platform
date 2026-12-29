"""Refuse a deployment unless every check of the revision, the image and the host agrees. GitHub, ssh and registry are fake."""
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
from types import SimpleNamespace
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

    def host_with(self, answers=(), recent="t", **changes):
        """A host whose Docker answers from memory and refuses every command that could change something."""
        host = runpy.run_path(str(ROOT / "tools/deploy_server.py"))["Host"](str(self.home), "https://example.test")
        (self.home / "compose.yaml").write_text("")
        host._config = dict(name="example", services={**{name: dict(environment={}) for name in SERVICES},
                                                      "postgres": dict(environment=dict(POSTGRES_USER="platform", POSTGRES_DB="platform"))})
        containers = [dict(Id=name, Image="image", RestartCount=0, Config=dict(Env=["REVISION=" + self.new], Labels={"com.docker.compose.service": name}),
                           State=dict(dict(Running=True, Restarting=False, StartedAt="2026-01-01T00:00:00Z"), **changes.get(name, {})),
                           NetworkSettings=dict(Networks=dict(isolated=dict(IPAddress="172.20.0.5", GlobalIPv6Address=""),
                                                              providers=dict(IPAddress="172.21.0.5", GlobalIPv6Address="")))) for name in SERVICES]
        self.asked = []

        def run(*command, check=True, **_):
            text, code = "", 0
            if command[1] == "ps":
                text = "\n".join(SERVICES)
            elif command[1] == "inspect":
                text = json.dumps(containers)
            elif "psql" in command:
                self.asked.append(command[-1])
                self.assertRegex(command[-1], "^SELECT ")
                text = recent if "pg_stat_activity" in command[-1] else "stand/migrations/001-first.sql"
            else:
                self.assertEqual(command[:7], ("docker", "compose", "exec", "-T", "api", "node", "-e"))
                questions = json.loads(command[-1])
                self.assertEqual({question[1] for question in questions}, {"GET"})
                text, code = json.dumps([[name, dict(answers or ()).get(name, 200)] for name, *_ in questions]), answers is None
            self.assertTrue(not code or not check, command)
            return subprocess.CompletedProcess(command, int(code), text.encode(), b"")

        host.run, host.problems = run, lambda: []
        return host

    def test_facts_tell_whether_the_services_really_work(self):
        services = self.host_with().facts()["services"]
        self.assertEqual(services["worker"], dict(revision=self.new, running=True, restarting=False, health=None,
                                                  started="2026-01-01T00:00:00Z", answer=200, working=True))
        self.assertIsNone(services["telegram"]["working"])
        query, = [text for text in self.asked if "pg_stat_activity" in text]
        self.assertIn("'172.20.0.5','172.21.0.5'", query)
        services = self.host_with(answers=dict(telegram=503, bridge="ECONNREFUSED"), recent="f",
                                  worker=dict(Health=dict(Status="unhealthy")), telegram=dict(Restarting=True)).facts()["services"]
        self.assertEqual((services["worker"]["health"], services["worker"]["working"]), ("unhealthy", False))
        self.assertEqual((services["telegram"]["restarting"], services["telegram"]["answer"]), (True, 503))
        self.assertEqual(services["bridge"]["answer"], "ECONNREFUSED")

    def test_the_server_keeps_its_own_waits(self):
        """The rehearsal shortens these waits in its copy of the script. The file for the server has to keep them."""
        host, now, orders = self.host_with(telegram=dict(Running=False)), [0.0], []
        clock = SimpleNamespace(monotonic=lambda: now[0], sleep=lambda seconds: now.__setitem__(0, now[0] + seconds))
        host.check.__func__.__globals__["time"] = clock
        with self.assertRaisesRegex(Exception, "telegram не работает"):
            host.check(dict(digest=None, services={}))
        self.assertTrue(60 <= now[0] <= 62, now)

        def run(*command, **_):
            orders.append(" ".join(map(str, command)))
            return subprocess.CompletedProcess(command, 0, b"", b"")

        host.run, host.containers = run, lambda: dict(postgres=dict(Id="postgres", Image="image"))
        host.migrate(self.home, "platform")
        host.dump(self.home / "copy.dump")
        for expected in ("lock_timeout=15s", "--lock-wait-timeout=15s"):
            self.assertTrue([text for text in orders if expected in text], (expected, orders))

    def test_facts_survive_a_stopped_api_and_ask_nothing_during_a_release(self):
        self.assertIsNone(self.host_with(answers=None).facts()["services"]["worker"]["answer"])
        host = self.host_with()
        host.busy = lambda: True
        self.assertIsNone(host.facts()["services"]["worker"]["answer"])
        self.assertEqual(self.asked, [])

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

    def test_permission_covers_exactly_the_named_migration(self):
        first, second = "stand/migrations/003-first-drop.sql", "stand/migrations/004-second-drop.sql"
        sha = self.release(_003_first_drop="DROP TABLE stand.a;\n", _004_second_drop="TRUNCATE stand.b;\n", _005_plain="SELECT 1;\n")
        self.refused("Отказ: .*" + second, "--allow-migration", first)
        self.refused("Отказ: .*" + first, "--allow-migration", second)
        both = ["--allow-migration", first, "--allow-migration", second]
        for extra in ("stand/migrations/005-plain.sql", "stand/migrations/001-first.sql", "stand/migrations/999-unknown.sql", "003-first-drop.sql"):
            self.refused("Отказ: .*" + extra, *both, "--allow-migration", extra)
        run, orders = self.deploy("plan", *both)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn(f"apply {sha} {' '.join(both)}", run.stdout)
        run, orders = self.deploy("apply", *both)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual([order["action"] for order in orders], ["facts", "apply"])
        for command in ("status", "rollback"):
            self.assertNotEqual(self.deploy(command, *both)[0].returncode, 0)

    def test_every_dangerous_form_is_found_with_its_line(self):
        forms = {"DELETE FROM stand.a;": "DELETE FROM stand.a",
                 "WITH gone AS (DELETE FROM ONLY stand.a RETURNING *) SELECT count(*) FROM gone;": "DELETE FROM ONLY stand.a",
                 "MERGE INTO stand.a t USING stand.b s ON t.id = s.id WHEN MATCHED THEN DELETE;": "DELETE",
                 "truncate table stand.a;": "truncate table stand.a",
                 "ALTER TABLE stand.a ADD COLUMN b int, DROP COLUMN c;": "stand.a DROP COLUMN c",
                 "ALTER TABLE stand.a DROP c;": "stand.a DROP c",
                 "ALTER TABLE stand.a RENAME TO b;": "stand.a RENAME TO b",
                 "ALTER TABLE stand.a SET SCHEMA other;": "stand.a SET SCHEMA other",
                 "ALTER TABLE stand.a ALTER COLUMN b TYPE numeric(10,2) USING b::numeric;": "ALTER COLUMN b TYPE numeric(10,2) USING",
                 "ALTER TABLE stand.a ALTER type SET DATA TYPE text;": "ALTER type SET DATA TYPE text",
                 'ALTER TABLE stand."a b" ALTER "drop" /* why */ SET NOT NULL;': 'stand."a b" ALTER "drop" SET NOT NULL',
                 "DO $$ BEGIN IF true THEN DROP TABLE stand.a; END IF; END $$;": "DROP TABLE stand.a",
                 "DO LANGUAGE plpgsql 'BEGIN DELETE FROM stand.a WHERE b = ''x''; END';": "DELETE FROM stand.a",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE stand.a DROP COLUMN %I', 'b'); END $$;": "stand.a DROP COLUMN %I",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE text', t, c); END $$;": "меняет тип – %I ALTER COLUMN %I TYPE text",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %1$I.%2$I ALTER %3$I SET DATA TYPE text', s, t, c); END $$;": "меняет тип – %1$I.%2$I ALTER %3$I SET",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE stand.%s ALTER a_%s TYPE text', t, c); END $$;": "меняет тип – stand.%s ALTER a_%s TYPE",
                 "DO $$ BEGIN EXECUTE format('ALTER TYPE %I ALTER ATTRIBUTE %-10I TYPE text', t, c); END $$;": "меняет тип – ALTER ATTRIBUTE %-10I",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %I ALTER %I SET NOT NULL', t, c); END $$;": "%I ALTER %I SET NOT NULL",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE ONLY %1$I DROP %2$I', t, c); END $$;": "удаляет – %1$I DROP %2$I",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %1$I RENAME %2$I TO %3$I', t, c, d); END $$;": "переносит – %1$I RENAME %2$I TO",
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %1$I SET SCHEMA %2$I', t, s); END $$;": "переносит – %1$I SET SCHEMA %2$I",
                 "DO $$ BEGIN EXECUTE format('TRUNCATE %1$I', t); END $$;": "очищает таблицу – TRUNCATE %1$I",
                 "DO $$ BEGIN EXECUTE format('DELETE FROM %1$I WHERE a = %2$L', t, v); END $$;": "стирает строки – DELETE FROM %1$I WHERE",
                 "DO $o$ BEGIN EXECUTE $i$ TRUNCATE stand.a $i$; END $o$;": "TRUNCATE stand.a",
                 "DO $$ DECLARE c text := 'DR' || 'OP TABLE stand.a'; BEGIN EXECUTE c; END $$;": "EXECUTE c",
                 "DO $$ BEGIN EXECUTE 'DR' || 'OP TABLE stand.a'; END $$;": "EXECUTE 'DR'",
                 "DO $$ BEGIN EXECUTE format('%s TABLE stand.a', 'DROP'); END $$;": "EXECUTE format",
                 "CREATE FUNCTION stand.f() RETURNS void LANGUAGE sql AS $f$ DELETE FROM stand.a $f$;": "в функции: стирает строки – DELETE FROM",
                 "CREATE PROCEDURE stand.p() LANGUAGE sql BEGIN ATOMIC DELETE FROM stand.a; END;": "DELETE FROM stand.a",
                 "UPDATE stand.a SET b = 2;": "меняет все строки: нет WHERE – UPDATE stand.a SET b = 2",
                 "UPDATE stand.a SET b = (SELECT c FROM stand.b WHERE id = 1);": "меняет все строки: нет WHERE",
                 "WITH all_rows AS (UPDATE stand.a SET b = 2 RETURNING *) SELECT * FROM all_rows WHERE b = 2;": "меняет все строки: нет WHERE",
                 "ALTER TABLE stand.a ADD COLUMN b text, ADD c int CHECK (c IN (1, 2)) NOT NULL;":
                     "новый обязательный столбец без значения по умолчанию – stand.a ADD c int",
                 'ALTER TABLE stand.a ADD COLUMN IF NOT EXISTS "not" text NOT NULL, ADD d int NOT NULL DEFAULT 1;': 'stand.a ADD COLUMN IF NOT EXISTS "not" text',
                 "DO $$ BEGIN EXECUTE format('ALTER TABLE %1$I ADD COLUMN %2$I text NOT NULL', t, c); END $$;": "%1$I ADD COLUMN %2$I text NOT NULL",
                 "ALTER TABLE stand.a ADD COLUMN value text NOT NULL;": "stand.a ADD COLUMN value text NOT NULL",
                 "ALTER TABLE stand.a ADD serial int NOT NULL REFERENCES stand.b ON DELETE SET DEFAULT;": "stand.a ADD serial int NOT NULL",
                 "ALTER TABLE stand.a ADD COLUMN b int NOT NULL DEFAULT  NULL;": "новый обязательный столбец",
                 "CREATE TABLE IF NOT EXISTS stand.a (id int); ALTER TABLE stand.a ADD COLUMN b int NOT NULL;": "новый обязательный столбец",
                 "DO $$ BEGIN IF true THEN CREATE TABLE stand.a (b int); END IF; UPDATE stand.a SET b = 1; END $$;": "меняет все строки: нет WHERE",
                 "UPDATE stand . a * SET b = 2 WHERE true;": "меняет все строки: нет WHERE",
                 "UPDATE stand.a SET b = 2 WHERE 1 = 1 RETURNING b;": "меняет все строки: нет WHERE",
                 "ALTER TABLE stand.a ADD NOT NULL b;": "запрещает пустое значение – stand.a ADD NOT NULL b",
                 "ALTER TABLE stand.a ADD CONSTRAINT filled NOT NULL b;": "stand.a ADD CONSTRAINT filled NOT NULL b",
                 "SELECT 'DROP TABLE stand.a' \\gexec": "\\gexec",
                 "SELECT 'it''s'; /* a /* nested */ note */ DROP VIEW stand.v;": "DROP VIEW stand.v",
                 "SELECT E'it\\'s'; DROP VIEW stand.w;": "DROP VIEW stand.w",
                 "/* never closed": "не удалось разобрать",
                 "SELECT 'never closed;": "не удалось разобрать"}
        # Each form is preceded by two lines, so its command stands on the third.
        self.release(**{f"_{100 + number}_form": "-- a note\nSELECT 1;\n" + sql + "\n"
                        for number, sql in enumerate(forms)})
        run, _ = self.deploy("plan")
        parts = dict(re.findall(r"  stand/migrations/(\d+)-form\.sql\n((?:    .*\n)*)", run.stdout))
        refused = set(re.findall(r"Отказ: Опасная миграция stand/migrations/(\d+)-form\.sql, строки: 3\.", run.stderr))
        for number, (sql, expected) in enumerate(forms.items(), 100):
            with self.subTest(sql):
                self.assertIn("    строка 3: ", parts[str(number)])
                self.assertIn(expected, parts[str(number)])
                self.assertIn(str(number), refused)

    def test_safe_migrations_need_no_permission(self):
        self.release(_003_safe="""-- DROP TABLE stand.a; DELETE FROM stand.a
/* TRUNCATE stand.a; /* nested */ ALTER TABLE stand.a RENAME TO b; */
CREATE TABLE stand.new (id int PRIMARY KEY, type text NOT NULL, b int, a int REFERENCES stand.a(id) ON DELETE CASCADE ON UPDATE SET NULL);
ALTER TABLE stand.new ADD COLUMN c int NOT NULL, ADD CHECK (c > 0);
CREATE UNIQUE INDEX one_b ON stand.new (b);
UPDATE stand.new SET b = 1;
ALTER TABLE stand.a ADD COLUMN ready bool NOT NULL DEFAULT false, ADD COLUMN n bigserial NOT NULL, ADD IF NOT EXISTS m serial8 NOT NULL, ADD COLUMN note text
  CHECK (note IS NOT NULL OR ready);
CREATE TYPE stand.mood AS ENUM ('drop', 'DELETE FROM stand.a');
ALTER TYPE stand.mood ADD VALUE 'RENAME';
ALTER TABLE stand.a ADD COLUMN type text DEFAULT 'DROP TABLE stand.a;', ADD COLUMN "drop" text;
ALTER TABLE stand.a ALTER COLUMN type SET DEFAULT $$TRUNCATE stand.a;$$, ALTER COLUMN b DROP NOT NULL, ALTER COLUMN c
  DROP DEFAULT;
CREATE TEMP TABLE scratch ON COMMIT DROP AS SELECT 1 AS one;
CREATE FUNCTION stand.t() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  -- DROP TABLE stand.a;
  IF TG_OP <> 'DELETE' THEN PERFORM 'DROP TABLE stand.a'; UPDATE stand.a SET b = 1; END IF; RETURN NEW; END $$;
CREATE TRIGGER t AFTER INSERT OR UPDATE OR DELETE ON stand.a FOR EACH ROW EXECUTE FUNCTION stand.t();
CREATE TRIGGER u BEFORE TRUNCATE ON stand.a EXECUTE FUNCTION stand.t();
DO $$ BEGIN EXECUTE format('ALTER TABLE stand.a ADD COLUMN %I text', 'x') ; EXECUTE 'SELECT 1' USING 1;
  EXECUTE format('ALTER TABLE %1$I ADD COLUMN %2$I text DEFAULT %3$L', 'a', 'x', 'DROP'); END $$;
GRANT SELECT, DELETE, TRUNCATE ON stand.a TO platform_app;
INSERT INTO stand.a (b) VALUES (1) ON CONFLICT (b) DO UPDATE SET b = 2;
SELECT * FROM stand.a FOR UPDATE;
""", _004_fill="UPDATE stand.a AS t SET b = 2 WHERE b IS NULL;\n",
                     _005_fill="DO $$ BEGIN EXECUTE format('UPDATE %1$I SET %2$I = 2 WHERE %2$I = 1', 'a', 'b'); END $$;\n",
                     _006_rule="ALTER TABLE stand.a ADD CONSTRAINT positive CHECK (b > 0);\nCREATE UNIQUE INDEX one ON stand.a (b);\n",
                     _007_merge="MERGE INTO stand.a t USING stand.b s ON t.id = s.id WHEN MATCHED THEN UPDATE SET b = s.b;\n")
        run, _ = self.deploy("plan")
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        # An UPDATE of chosen rows and a new constraint are shown and do not stop the release.
        self.assertEqual(re.findall("    строка .*", run.stdout), ["    строка 1: меняет строки – UPDATE stand.a AS t SET b = 2 WHERE b IS NULL",
                                                                       "    строка 1: меняет строки – UPDATE %1$I SET %2$I = 2 WHERE %2$I = 1",
                                                                       "    строка 1: новое ограничение на готовой таблице – stand.a ADD CONSTRAINT positive CHECK (b > 0)",
                                                                       "    строка 2: новое ограничение на готовой таблице – CREATE UNIQUE INDEX one ON stand.a (b)",
                                                                       "    строка 1: меняет строки – UPDATE SET b = s.b"])
        self.assertEqual(self.deploy("apply")[1][-1]["action"], "apply")

    def test_every_migration_of_the_product_can_be_read(self):
        shutil.copytree(ROOT / "apps/server/modules", self.root / "apps/server/modules", dirs_exist_ok=True,
                        ignore=lambda folder, names: [name for name in names if Path(folder, name).is_file() and not name.endswith(".sql")])
        self.release()
        run, _ = self.deploy("plan")
        self.assertIn("  stand/migrations/191-retire-profiles.sql\n    строка 3: удаляет – DROP TABLE stand.profile_space\n", run.stdout)
        self.assertNotRegex(run.stdout + run.stderr, "не удалось разобрать|Traceback|собирается|psql")

    def test_dangerous_migration_stops_before_the_interrupted_release_is_resolved(self):
        name = "stand/migrations/003-drop.sql"
        sha = self.release(_003_drop="DROP TABLE stand.a;\n")
        current = dict(id="a", revision=self.new, digest=self.digest)
        applied = [*self.facts["migrations"], "stand/migrations/002-second.sql"]
        # The interrupted release may have applied it already: the copy of the database returns without it.
        for phase, migrations in (("prepare", applied), ("closed", applied), ("migrating", [*applied, name]), ("switching", [*applied, name])):
            with self.subTest(phase=phase):
                self.put("facts", {**self.facts, "migrations": migrations, "current": current,
                                   "operation": dict(kind="apply", phase=phase, revision=sha)})
                self.refused("Отказ: .*" + name)
                self.put("exits", {"resolve": 1})
                self.assertEqual([order["action"] for order in self.deploy("apply", "--allow-migration", name)[1]], ["facts", "resolve"])
                self.put("exits", {})
        # Behind an open entrance the data stays, so nothing is ahead of it.
        self.put("facts", {**self.facts, "migrations": [*applied, name], "current": current,
                           "operation": dict(kind="apply", phase="open", revision=sha)})
        self.put("exits", {"resolve": 1})
        self.assertEqual([order["action"] for order in self.deploy("apply")[1]], ["facts", "resolve"])

    def test_unread_database_is_the_reason_and_not_the_migrations(self):
        """Without the list of applied migrations every old one would look new."""
        self.release(_003_drop="DROP TABLE stand.a;\n")
        stopped = {**self.facts, "migrations": None, "problems": ["PostgreSQL не работает"]}
        self.put("facts", stopped)
        for permission in ([], ["--allow-migration", "stand/migrations/003-drop.sql"]):
            self.refused("Отказ: PostgreSQL не работает", *permission)
            text = "".join(getattr(self.deploy("plan", *permission)[0], stream) for stream in ("stdout", "stderr"))
            self.assertNotRegex(text, "Опасная миграция|DROP TABLE|назван для|Выпускать нечего")
        # The way back from an interrupted release does not depend on what comes after it.
        self.put("exits", {"resolve": 1})
        for phase in ("closed", "migrating", "switching", "open"):
            with self.subTest(phase=phase):
                self.put("facts", {**stopped, "operation": dict(kind="apply", phase=phase, revision=self.new)})
                self.assertEqual([order["action"] for order in self.deploy("apply")[1]], ["facts", "resolve"])

    def test_the_server_tells_an_unread_database_from_an_empty_one(self):
        host = self.host_with()
        self.assertEqual(host.facts()["migrations"], ["stand/migrations/001-first.sql"])

        def fail(*_, **__):
            raise host.facts.__func__.__globals__["Failure"]("psql")
        host.psql = fail
        self.assertEqual({key: host.facts()[key] for key in ("migrations", "problems")},
                         dict(migrations=None, problems=["Не удалось прочитать базу"]))

    def change_file(self, name, text="changed\n"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return self.release("Изменить " + name)

    def running(self, revision, **facts):
        self.put("facts", {**self.facts, "migrations": [*self.facts["migrations"], "stand/migrations/002-second.sql"],
                           "services": {name: dict(revision=revision, running=True) for name in SERVICES}, **facts})

    def test_nothing_is_released_when_the_product_did_not_change(self):
        for name in ("Dockerfile", ".dockerignore"):
            shutil.copy(ROOT / name, self.root)
        installed = self.release()
        self.change_file("docs/design/deploy.md")
        self.change_file("tools/deploy_extra.py")
        latest = self.change_file("tests/some.test.ts")
        # Neither GitHub nor the image matters when there is nothing to install.
        self.put("runs", [])
        self.published.clear()
        self.running(installed)
        for args in (("plan",), ("apply",), ("apply", latest), ("apply", installed)):
            run, orders = self.deploy(*args)
            self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
            self.assertIn("Выпускать нечего", run.stdout)
            self.assertNotIn("Можно ставить", run.stdout)
            self.assertEqual({order["action"] for order in orders}, {"facts"})
        self.refused("999-unknown", "--allow-migration", "stand/migrations/999-unknown.sql")
        # An interrupted release is resolved all the same.
        self.running(installed, operation=dict(kind="apply", phase="open", revision=installed))
        self.put("exits", {"resolve": 1})
        self.assertIn("незаверш", self.deploy("plan")[0].stderr)
        self.assertEqual([order["action"] for order in self.deploy("apply")[1]], ["facts", "resolve"])
        self.put("exits", {})
        # In doubt there is something to install.
        for change in (dict(migrations=self.facts["migrations"]),
                       dict(services={name: dict(revision=installed, running=name != "worker") for name in SERVICES}),
                       dict(services={name: dict(revision=self.old if name == "bridge" else installed, running=True) for name in SERVICES})):
            with self.subTest(change=change):
                self.running(installed, **change)
                self.assertNotIn("Выпускать нечего", self.deploy("plan")[0].stdout)
        self.running(installed, migrations=["stand/migrations/999-foreign.sql"])
        self.refused("999-foreign")

    def test_every_part_of_the_image_is_the_product(self):
        shutil.copy(ROOT / "Dockerfile", self.root)
        before = self.release()
        for name in ("apps/web/home.ts", "apps/web/assets/notes.md", "packages/contracts/index.ts", "package.json", "package-lock.json",
                     "tsconfig.json", "tools/migrate.sh", "tools/scenarios/run.mjs", "docs/design/feature-checks/1.json",
                     "tests/fixtures/recovery.webm", ".dockerignore", "Dockerfile"):
            with self.subTest(name):
                self.running(before)
                # The last one brings the whole context, so any file may be in the image.
                before = self.change_file(name, *(["FROM scratch\nADD . /\n"] if name == "Dockerfile" else []))
                run, _ = self.deploy("plan")
                self.assertEqual(run.returncode, 0, run.stderr)
                self.assertIn("Можно ставить", run.stdout)
        self.running(before)
        self.change_file("README.md")
        self.assertIn("Можно ставить", self.deploy("plan")[0].stdout)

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
