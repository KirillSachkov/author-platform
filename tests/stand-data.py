"""Pull a sanitised copy from a synthetic installation behind a controlled ssh command."""
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import docker_retry  # noqa: E402

IMAGE = re.search(r"&postgres-image (\S+)", (ROOT / "compose.yaml").read_text())[1]
SCRATCH = "ap-stand-data"
SOURCE = "ap-data-test-" + secrets.token_hex(4)
REVISION = "b" * 40
AUTHOR = "author@studio.example"
# Synthetic people. None of these values may survive in a copy.
PERSONAL = ("anna@people.example", "boris@people.example", "Анна", "Борис", "7312345678", "7387654321",
            "+79990001122", "0000111122", "rebill-secret", "session-secret")
# Last digits of the card as a separate value: a timestamp or an identifier may contain them by chance.
CARD = r"(?<![\w.-])4242(?![\w-])"
BLOCK, LESSON = "00000000-0000-4000-8000-0000000000e2", "00000000-0000-4000-8000-0000000000e1"
LINKS = {BLOCK: dict(material=LESSON, digest="a" * 64, seconds=5400, internal="not for a copy",
                     url="https://school.example/lesson?token=hidden", chapters=[dict(start=4200, title="Итоги")])}
SEED = """
INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES
 ('owner','Автор школы','author@studio.example',true,'2026-01-01',now()),
 ('anna','Анна','Anna@People.example',true,'2026-01-02',now()),
 ('boris','Борис',NULL,false,'2026-01-03',now());
INSERT INTO identity.author(user_id) VALUES ('owner');
INSERT INTO identity.session(id,token,"expiresAt","userId","ipAddress","createdAt","updatedAt")
 VALUES ('s','session-secret',now()+interval '1 day','anna','203.0.113.7',now(),now());
INSERT INTO identity.verification(id,identifier,value,"expiresAt","createdAt","updatedAt")
 VALUES ('v','anna@people.example','123456',now(),now(),now());
INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES ('boris','7312345678','5550001');
INSERT INTO identity.contact_notification VALUES (gen_random_uuid(),'boris@people.example',now());
INSERT INTO funnels.contact(bot,id) VALUES ('5550001','7312345678'),('5550001','7387654321');
INSERT INTO funnels.profile(bot,id,first_name,last_name,username) VALUES ('5550001','7387654321','Анна','Закрытова','anna_private');
INSERT INTO funnels.event(bot,update_id,contact_id,action,occurred_at) VALUES ('5550001',11,'7387654321','unsubscribe',now());
INSERT INTO funnels.delivery(id,bot,contact_id,kind,body,due_at,state) VALUES
 (gen_random_uuid(),'5550001','7312345678','service','{"text":"Анна, привет"}',now(),'pending'),
 (gen_random_uuid(),'5550001','7387654321','service','{"text":"Борис, привет"}',now(),'delivered');
INSERT INTO commerce_club_waitlist(account_id,source,via,consented_at) VALUES ('bot:7387654321','video','bot',now()),
 ('anna',NULL,'site',now());
INSERT INTO commerce_club_windows(id,title,mode,starts_at,ends_at,after_mode)
 VALUES ('00000000-0000-4000-8000-0000000000d1','Весна','open',now(),now()+interval '1 day','waitlist');
INSERT INTO commerce_club_messages(window_id,revision,messages,approved_at) VALUES ('00000000-0000-4000-8000-0000000000d1',1,'[]',now());
INSERT INTO commerce_club_notices(window_id,message,subject,state) VALUES
 ('00000000-0000-4000-8000-0000000000d1','open','bot:7387654321','delivered'),
 ('00000000-0000-4000-8000-0000000000d1','open','anna','waiting');
INSERT INTO commerce_offers(id,title,amount,parts)
 VALUES ('00000000-0000-4000-8000-0000000000a1','Курс',1000,'[]');
INSERT INTO commerce_personal_links(request_id,command,title,amount,parts,recipient_kind,recipient,note,author_id)
 VALUES (gen_random_uuid(),'{"amount":1000,"note":"Борис просил"}','Клуб',1000,'[]','email','boris@people.example','Борис просил','owner');
-- The terms of a course link name the public address of the author.
INSERT INTO commerce_personal_links(request_id,command,title,amount,parts,purchase_terms,author_id)
 SELECT gen_random_uuid(),jsonb_build_object('product',jsonb_build_object('kind','courses','terms',terms)),'Курс',1000,'[]',terms,'owner'
 FROM (SELECT '{"text":"Вопросы: help@studio.example"}'::jsonb AS terms) t;
INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts,receipt_contact) VALUES
 ('00000000-0000-4000-8000-0000000000b1','anna','anna@people.example','00000000-0000-4000-8000-0000000000a1','Курс',1000,'RUB','[]','+79990001122');
INSERT INTO commerce_attempts(id,order_id,connection,method,external_id,terminal,receipt_contact) VALUES
 ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-0000000000b1','tbank','card','0000111122','terminal','boris@people.example');
INSERT INTO commerce_prodamus_reviews(attempt_id,outcome,author_id)
 VALUES ('00000000-0000-4000-8000-0000000000c1','closed','synthetic-operator');
INSERT INTO commerce_payments(connection,external_id,attempt_id,amount)
 VALUES ('tbank','0000111122','00000000-0000-4000-8000-0000000000c1',1000);
INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,parent_payment,rebill_id,card_key,last_four)
 VALUES ('00000000-0000-4000-8000-0000000000c1','anna','terminal',1000,'2026-01-02','active','0000111122','rebill-secret',repeat('a',64),'4242');
INSERT INTO commerce_grant_batches(request_key,digest,actor,reason,issued,starts_at)
 VALUES (gen_random_uuid(),'d','owner','Просила Анна, anna@people.example','[]',now());
INSERT INTO commerce_support_messages(kind,account_id) VALUES ('link_email','boris');
INSERT INTO materials_drafts(id,title,blocks,version) VALUES
 (gen_random_uuid(),'Урок','[{"text":"Напиши на help@service.example"}]',1);
UPDATE materials_drafts SET component_links='{"test":"club-note"}';
INSERT INTO materials_publications(id,title,blocks,version,component_links)
 SELECT id,title,blocks,version,component_links FROM materials_drafts;
INSERT INTO catalogue_library_connections(id,account_id,status,expires_at,token_hash)
 VALUES ('device-test','anna','active',now()+interval '1 hour','synthetic-digest');
INSERT INTO catalogue_resources(draft,published,draft_overview,published_overview)
 VALUES ('{}','{}','{"summary":"Для проверки"}','{"summary":"Для проверки"}');
INSERT INTO catalogue_library_editions(id,version,bundle,component_overviews)
 VALUES ('case','1.0.0','{"id":"case","version":"1.0.0","access":"club"}','{"part":{"summary":"Для проверки"}}');
INSERT INTO learning_resource_bookmarks(account_id,resource_id) VALUES
 ('anna','00000000-0000-8000-8000-000000000001'),('anna','00000000-0000-4000-8000-000000000002');
INSERT INTO learning_bookmarks(account_id,material_id) VALUES ('anna',gen_random_uuid());
"""


# Runs a pull as its own process, so a test can end it from outside.
PULL = """import os, pwd, runpy, sys
from types import SimpleNamespace
root, home, lifetime = sys.argv[1:]
sys.path.insert(0, root)
pwd.getpwuid = lambda _: SimpleNamespace(pw_dir=home)
run = runpy.run_path(root + "/stand")["run"]
from tools import stand_data
stand_data.SCRATCH_SECONDS = int(lifetime)
run("data-pull")
"""


def docker(*command, **options):
    # The first container brings its image from the registry.
    run = docker_retry.run if command[0] == "run" else subprocess.run
    result = run(["docker", *command], capture_output=True, **options)
    assert result.returncode == 0, result.stderr.decode()[-1500:]
    return result.stdout


def sql(statement, database="platform"):
    return docker("exec", "-i", SOURCE, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", "-d", database,
                  input=statement.encode()).decode().strip()


def running(container):
    return container.encode() in docker("ps", "--format", "{{.Names}}").split()


def source_rows():
    return subprocess.run(["docker", "exec", SCRATCH, "psql", "-XAtq", "-U", "platform", "-c",
                           'SELECT count(*)>0 FROM identity."user"'], capture_output=True).stdout.strip() == b"t"


def eventually(condition, seconds):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if condition():
            return True
        time.sleep(0.3)
    return False


def setUpModule():
    docker("run", "-d", "--rm", "--name", SOURCE, "-e", "POSTGRES_USER=platform", "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
           "-v", f"{ROOT}/apps/server/modules:/source/apps/server/modules:ro",
           "-v", f"{ROOT}/tools/migrate.sh:/migrate.sh:ro", IMAGE)
    unittest.addModuleCleanup(docker, "rm", "-fv", SOURCE)
    for _ in range(60):
        if not subprocess.run(["docker", "exec", SOURCE, "pg_isready", "-h", "127.0.0.1"], capture_output=True).returncode:
            break
        time.sleep(0.5)
    docker("exec", "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=platform", "-e", "PGDATABASE=platform", SOURCE,
           "sh", "/migrate.sh")
    sql(SEED)


class StandData(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.cache = self.home / ".local/state/author-platform/data"
        self.config = self.home / "source.json"
        self.config.write_text(json.dumps(dict(ssh="synthetic", directory="/srv/school", objects="/srv/school/objects")))
        self.config.chmod(0o600)
        objects = self.home / "objects/material"
        objects.mkdir(parents=True)
        (objects / "picture").write_bytes(b"synthetic image")
        (self.home / "links.json").write_text(json.dumps(LINKS))
        ssh = self.home / "ssh"
        ssh.write_text(f"""#!/bin/sh
for remote; do :; done
echo "$remote" >> '{self.home}/remote.log'
case "$remote" in
  *REVISION*) echo {REVISION} ;;
  *RECORDING_LINKS*) cat '{self.home}/links.json' ;;
  *pg_dump*) [ -z "$BROKEN_DUMP" ] || {{ docker exec {SOURCE} pg_dump -U platform -Fc platform | head -c 9000; exit 1; }}
    docker exec {SOURCE} pg_dump -U platform -Fc platform; [ -z "$STALLED_DUMP" ] || exec sleep 60 ;;
  *tar*) tar -C '{self.home}/objects' -cf - . ;;
  *) exit 99 ;;
esac
""")
        ssh.chmod(0o700)
        self.enterContext(patch.dict(os.environ, {
            "PATH": str(self.home) + os.pathsep + os.environ["PATH"], "STAND_DATA_CONFIG_FILE": str(self.config)}))
        self.enterContext(patch.object(sys, "path", [str(ROOT), *sys.path]))
        with patch("pwd.getpwuid", return_value=SimpleNamespace(pw_dir=str(self.home))):
            self.run_stand = runpy.run_path(str(ROOT / "stand"))["run"]

    def copy(self):
        return self.cache / json.loads((self.cache / "current.json").read_text())["directory"]

    def open_copy(self):
        """Restore the cached dump beside the source database and return its plain text."""
        sql("DROP DATABASE IF EXISTS copied", "postgres")
        sql("CREATE DATABASE copied", "postgres")
        docker("exec", "-i", SOURCE, "pg_restore", "--exit-on-error", "-U", "platform", "-d", "copied",
               input=(self.copy() / "database.dump").read_bytes())
        return docker("exec", SOURCE, "pg_dump", "-U", "platform", "--data-only", "--inserts", "copied").decode()

    def test_copy_keeps_the_school_and_drops_personal_data(self):
        result = self.run_stand("data-pull")
        self.assertEqual(result["revision"], REVISION)
        text = self.open_copy()
        for value in PERSONAL:
            self.assertNotIn(value.lower(), text.lower())
        self.assertNotRegex(text, CARD)
        self.assertEqual(sql('SELECT name,email FROM identity."user" JOIN identity.author ON id=user_id', "copied"),
                         "Автор школы|" + AUTHOR)
        self.assertEqual(sql('SELECT name,email FROM identity."user" WHERE id=\'anna\'', "copied"),
                         "Ученик 1|student-1@copy.example.test")
        self.assertEqual(sql("SELECT email FROM commerce_orders", "copied"), "student-1@copy.example.test")
        self.assertEqual(sql("SELECT count(*) FROM commerce_prodamus_reviews", "copied"), "0")
        # The author's own text is the content of the school.
        self.assertIn("help@service.example", text)
        self.assertEqual(sql("SELECT count(*) FROM learning_bookmarks", "copied"), "1")

    def test_copy_has_no_sessions_links_or_pending_messages(self):
        self.run_stand("data-pull")
        self.open_copy()
        self.assertEqual(sql("""SELECT (SELECT count(*) FROM identity.session),(SELECT count(*) FROM identity.verification),
            (SELECT count(*) FROM identity.telegram_link),(SELECT count(*) FROM identity.contact_notification),
            (SELECT count(*) FROM commerce_support_messages WHERE state='pending'),
            (SELECT string_agg(state,',') FROM funnels.delivery)""", "copied"), "0|0|0|0|0|delivered")
        self.assertEqual(sql("""SELECT (SELECT count(*) FROM catalogue_library_connections),
            (SELECT component_links FROM materials_drafts),(SELECT component_links FROM materials_publications)""",
            "copied"), "0|{}|{}")
        self.assertEqual(sql("""SELECT (SELECT count(*) FROM catalogue_library_editions),
                         (SELECT count(*) FROM catalogue_resources
                          WHERE published_overview IS NOT NULL OR draft_overview IS NOT NULL)""", "copied"), "0|0")
        self.assertEqual(sql("SELECT resource_id FROM learning_resource_bookmarks", "copied"),
                         "00000000-0000-4000-8000-000000000002")
        # A plan of the sales window arrives unconfirmed, and the waitlist keeps one stand-in per person.
        self.assertEqual(sql("""SELECT (SELECT count(*) FROM commerce_club_messages WHERE approved_at IS NOT NULL),
            (SELECT string_agg(state,',') FROM commerce_club_notices),(SELECT count(*) FROM commerce_club_waitlist w
             JOIN commerce_club_notices n ON n.subject=w.account_id JOIN funnels.contact c ON w.account_id='bot:'||c.id)""",
            "copied"), "0|delivered|1")
        # The local bot reads the same audience under its controlled name.
        self.assertEqual(sql("SELECT bot,count(*) FROM funnels.contact GROUP BY 1", "copied"), "controlled|2")
        self.assertEqual(sql("SELECT first_name,last_name,username FROM funnels.profile", "copied"), "Контакт||")

    def test_source_is_only_read_and_files_are_private(self):
        self.run_stand("data-pull")
        remote = (self.home / "remote.log").read_text().splitlines()
        self.assertEqual(remote, [
            "cd /srv/school && docker compose exec -T api printenv REVISION",
            "cd /srv/school && docker compose exec -T postgres pg_dump -U platform -d platform -Fc",
            "tar -C /srv/school/objects -cf - .",
            "cd /srv/school && docker compose exec -T web sh -c 'printenv STAND_RECORDING_LINKS || :'"])
        for path in [self.cache, *self.cache.rglob("*")]:
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o700 if path.is_dir() else 0o600, path)
        first = self.copy()
        self.run_stand("data-pull")
        self.assertNotEqual(first, self.copy())
        self.assertEqual(sorted(p.name for p in self.cache.iterdir()), sorted([self.copy().name, "current.json"]))

    def test_copy_lists_recordings_without_their_files(self):
        self.run_stand("data-pull")
        copy = self.copy()
        self.assertEqual(json.loads((copy / "recordings.json").read_text()), {BLOCK: dict(
            material=LESSON, digest="a" * 64, seconds=5400, url="https://school.example/lesson",
            chapters=[dict(start=4200, title="Итоги")])})
        (copy / "recordings.json").write_text("{}")
        with self.assertRaisesRegex(SystemExit, "повреждена"):
            self.run_stand("data-load", light=True)

    def test_source_without_recordings(self):
        (self.home / "links.json").write_text("")
        self.run_stand("data-pull")
        self.assertFalse((self.copy() / "recordings.json").exists())
        (self.home / "links.json").write_text('{"not-a-block": {}}')
        before = self.copy()
        with self.assertRaisesRegex(SystemExit, "записей") as refusal:
            self.run_stand("data-pull")
        self.assertNotIn("not-a-block", str(refusal.exception))
        self.assertEqual(self.copy(), before)

    def test_lack_of_memory_is_named(self):
        from tools import stand_data
        with patch.object(stand_data, "SCRATCH_MEMORY", "70m"), self.assertRaisesRegex(SystemExit, "памяти"):
            self.run_stand("data-pull")
        self.assertFalse((self.cache / "current.json").exists())

    def test_failed_pull_keeps_the_previous_copy(self):
        self.run_stand("data-pull")
        before = self.copy()
        with patch.dict(os.environ, BROKEN_DUMP="1"), self.assertRaises(SystemExit):
            self.run_stand("data-pull")
        self.assertEqual(self.copy(), before)
        self.assertEqual(sorted(p.name for p in self.cache.iterdir()), sorted([before.name, "current.json"]))
        self.assertNotIn(b"ap-stand-data", docker("ps", "-a", "--format", "{{.Names}}"))

    def test_interrupted_pull_leaves_no_source_data(self):
        for ending, lifetime in ((signal.SIGTERM, 600), (signal.SIGHUP, 600), (signal.SIGKILL, 12)):
            with self.subTest(ending.name):
                self.addCleanup(subprocess.run, ["docker", "rm", "-fv", SCRATCH], capture_output=True)
                pull = subprocess.Popen([sys.executable, "-c", PULL, str(ROOT), str(self.home), str(lifetime)],
                                        env=dict(os.environ, STALLED_DUMP="1"), stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL, start_new_session=True)
                self.assertTrue(eventually(source_rows, 40), "the source rows did not arrive")
                pull.send_signal(ending)
                self.assertNotEqual(pull.wait(20), 0)
                if ending == signal.SIGKILL:
                    # Nobody is left to remove the container. Its memory ends with its own lifetime.
                    self.assertTrue(eventually(lambda: not running(SCRATCH), 25))
                    os.killpg(pull.pid, signal.SIGKILL)
                else:
                    self.assertNotIn(SCRATCH.encode(), docker("ps", "-a", "--format", "{{.Names}}"))
                    self.assertEqual(list(self.cache.iterdir()), [])
        self.run_stand("data-pull")

    def test_unclassified_storage_stops_the_pull(self):
        for change, undo, name in (
            ("CREATE TABLE crm_lead(id uuid, email text)", "DROP TABLE crm_lead", "crm_lead"),
            ("ALTER TABLE learning_bookmarks ADD COLUMN note text", "ALTER TABLE learning_bookmarks DROP COLUMN note",
             "learning_bookmarks.note"),
            ("ALTER TABLE learning_bookmarks ADD COLUMN access_token uuid",
             "ALTER TABLE learning_bookmarks DROP COLUMN access_token", "learning_bookmarks.access_token"),
        ):
            with self.subTest(name):
                sql(change)
                try:
                    with self.assertRaisesRegex(SystemExit, name.replace(".", r"\.")):
                        self.run_stand("data-pull")
                finally:
                    sql(undo)
                self.assertFalse((self.cache / "current.json").exists())

    def test_trace_of_a_person_in_course_text_stops_the_pull(self):
        sql("INSERT INTO materials_drafts(id,title,blocks,version) VALUES "
            "('00000000-0000-4000-8000-0000000000d1','Урок','[{\"text\":\"anna@people.example\"}]',1)")
        try:
            with self.assertRaisesRegex(SystemExit, "materials_drafts") as refusal:
                self.run_stand("data-pull")
            self.assertNotIn("anna", str(refusal.exception))
        finally:
            sql("DELETE FROM materials_drafts WHERE id='00000000-0000-4000-8000-0000000000d1'")
        self.assertFalse((self.cache / "current.json").exists())

    def test_listed_recipients_of_a_post_become_stand_ins(self):
        # One recipient is a contact of the bot, another has never written to it.
        for recipients in (["6123456789"], ["7312345678", "6123456789"]):
            draft = dict(title="Новость", sendAt=None, body=dict(text="Привет"),
                         target=dict(kind="broadcast", recipients=recipients, topic="Курс"))
            sql(f"INSERT INTO funnels.message(id,revision,bot,draft,author) VALUES (gen_random_uuid(),1,'5550001',"
                f"'{json.dumps(draft)}','owner'),(gen_random_uuid(),1,'5550001',"
                """'{"title":"Всем","target":{"kind":"broadcast","recipients":"all"}}','owner'),
                (gen_random_uuid(),1,'5550001','{"title":"Канал","target":{"kind":"channel"}}','owner')""")
            with self.subTest(recipients):
                try:
                    self.run_stand("data-pull")
                finally:
                    sql("DELETE FROM funnels.message")
                self.assertNotIn("6123456789", self.open_copy())
                saved = [json.loads(line) for line in
                         sql("SELECT draft FROM funnels.message ORDER BY draft->>'title'", "copied").splitlines()]
                self.assertEqual([item["title"] for item in saved], ["Всем", "Канал", "Новость"])
                self.assertEqual((saved[0]["target"]["recipients"], saved[1]["target"]), ("all", {"kind": "channel"}))
                self.assertEqual({**saved[2], "target": {**saved[2]["target"], "recipients": recipients}}, draft)
                masked = saved[2]["target"]["recipients"]
                self.assertEqual(len(masked), len(recipients))
                for value in masked:
                    self.assertRegex(value, r"^8\d{15}$")
                if len(masked) == 2:
                    self.assertIn(masked[0], sql("SELECT id FROM funnels.contact", "copied").splitlines())

    def test_news_forgets_the_digest_of_its_readers(self):
        # A short list of accounts and Telegram numbers can be guessed from its plain digest.
        sql("INSERT INTO funnels.announcement(id,command,published) VALUES (gen_random_uuid(),"
            f"""'{{"title":"Клуб","notify":true,"confirmed":true,"approval":{{"audience":1,"audienceDigest":"{'d' * 64}"}}}}',true),"""
            """(gen_random_uuid(),'{"title":"Без рассылки"}',true)""")
        try:
            self.run_stand("data-pull")
        finally:
            sql("DELETE FROM funnels.announcement")
        self.assertNotIn("d" * 64, self.open_copy())
        self.assertEqual(sql("SELECT command->>'title',command->'approval'->>'audience' FROM funnels.announcement "
                             "ORDER BY 1", "copied"), "Без рассылки|\nКлуб|1")

    def test_unknown_person_inside_a_document_stops_the_pull(self):
        for content in ('{"steps":[{"recipients":["6123456789"]}]}', '{"steps":[{"telegramId":6123456789}]}',
                        '{"note":{"email":"unknown@people.example"}}'):
            sql(f"INSERT INTO funnels.draft(slug,revision,content) VALUES ('leak',1,'{content}')")
            try:
                with self.subTest(content):
                    with self.assertRaisesRegex(SystemExit, "funnels.draft.content") as refusal:
                        self.run_stand("data-pull")
                    self.assertNotRegex(str(refusal.exception), "6123456789|unknown")
            finally:
                sql("DELETE FROM funnels.draft_history; DELETE FROM funnels.draft")

    def test_trace_of_a_payment_is_found_in_any_case(self):
        sql("""INSERT INTO commerce_payment_refs(connection,external_id) VALUES ('tbank','Pay-ABCdef9');
            INSERT INTO materials_drafts(id,title,blocks,version) VALUES
            ('00000000-0000-4000-8000-0000000000d1','Урок','[{"text":"Платёж Pay-ABCdef9"}]',1)""")
        try:
            with self.assertRaisesRegex(SystemExit, "materials_drafts"):
                self.run_stand("data-pull")
        finally:
            sql("DELETE FROM materials_drafts WHERE id='00000000-0000-4000-8000-0000000000d1';"
                "DELETE FROM commerce_payment_refs WHERE external_id='Pay-ABCdef9'")

    def test_pull_deletes_only_its_own_directories(self):
        own = self.cache / "20260102T030405-0a1b2c"
        for path in (own, self.cache / "family-photos", self.cache / "20260102T030405"):
            path.mkdir(parents=True)
            (path / "file").write_text("content")
        self.run_stand("data-pull")
        self.assertEqual({path.name for path in self.cache.iterdir()},
                         {"family-photos", "20260102T030405", "current.json", self.copy().name})
        (self.cache / "current.json").write_text(json.dumps(dict(directory="family-photos")))
        self.run_stand("data-pull")
        self.assertTrue((self.cache / "family-photos/file").exists())

    def test_copy_of_earlier_rules_is_refused(self):
        self.run_stand("data-pull")
        manifest = self.copy() / "backup.json"
        manifest.write_text(json.dumps(json.loads(manifest.read_text()) | dict(sanitised="author-platform-copy-v1")))
        with self.assertRaisesRegex(SystemExit, "текущими правилами"):
            self.run_stand("data-load", light=True)

    def test_copy_admits_only_the_project_of_kinescope(self):
        refuse = self.run_stand.__globals__["refuse_external_providers"]
        profile = self.home / "video.env"
        project = "# Synthetic\nKINESCOPE_PROJECT_ID=00000000-0000-4000-8000-000000000034\n"
        profile.write_text(project)
        refuse(dict(path=str(profile)), (None,))
        refuse(None, (None,))
        for line in ("KINESCOPE_API_TOKEN=synthetic", "KINESCOPE_DELETE_TOKEN=synthetic", "KINESCOPE_API_TOKEN=",
                     "export KINESCOPE_API_TOKEN=synthetic", "KINESCOPE_API_TOKEN: synthetic", "KINESCOPE_DELETE_TOKEN",
                     "TBANK_TERMINAL=synthetic", "FUTURE_PROVIDER_KEY=synthetic", "'broken"):
            profile.write_text(project + line + "\n")
            with self.subTest(line), patch.dict(os.environ, KINESCOPE_DELETE_TOKEN="synthetic"):
                with self.assertRaisesRegex(SystemExit, "Kinescope") as refusal:
                    refuse(dict(path=str(profile)), (None,))
                self.assertNotIn("synthetic", str(refusal.exception))
        with self.assertRaisesRegex(SystemExit, "только с локальной почтой"):
            refuse(None, (None, dict(path="bank")))

    def test_stand_never_takes_the_open_mail_of_the_working_site(self):
        refuse = self.run_stand.__globals__["refuse_open_mail"]
        refuse("POSTBOX_FROM=any@example.test\nPOSTBOX_RECIPIENT=owner@example.test\n")
        for line in ("POSTBOX_RECIPIENT=any", "export POSTBOX_RECIPIENT='any'", "POSTBOX_RECIPIENT: any"):
            with self.subTest(line), self.assertRaisesRegex(SystemExit, "один адрес"):
                refuse(line + "\n")

    def test_public_source_settings_are_refused(self):
        self.config.chmod(0o640)
        with self.assertRaisesRegex(SystemExit, "0600"):
            self.run_stand("data-pull")
        self.assertFalse((self.home / "remote.log").exists())

    def test_load_needs_a_copy_and_local_providers(self):
        with self.assertRaisesRegex(SystemExit, "data pull"):
            self.run_stand("data-load", light=True)


if __name__ == "__main__":
    unittest.main()
