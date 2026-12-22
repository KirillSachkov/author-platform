"""Bring a sanitised copy of a source installation to a local stand.

pull() streams the source dump into a disposable database without a network,
sanitises and verifies it there, and stores only the result. load() swaps that
copy into the caller's own stand and returns to the prior data after a failure.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import tarfile
import time
from urllib.parse import urlsplit

from tools import backup
from tools.stand_data_rules import (BOT, CONTENT, EMAIL, JOURNAL_KEYS, KEEP, KEPT, NEWS, PAYMENT, PERSONAL_FIELDS, POST,
                                    REMOVED_ROWS, SUBJECT, TELEGRAM, WIPED)

ROOT = Path(__file__).resolve().parents[1]
SCRATCH = "ap-stand-data"
SANITISED = "author-platform-copy-v2"
# A reserved zone, so a stand-in never collides with a source address.
STAND_IN = "copy.example.test"
SAFE_TYPES = {"uuid", "timestamp with time zone", "boolean", "integer", "smallint", "date", "double precision"}
SENSITIVE = re.compile("mail|phone|telegram|person|recipient|contact_id|token|secret|password|card|address", re.I)
OBJECTS = "/var/lib/material-objects"
SCRATCH_MEMORY = "1g"
# The container ends by itself, so a killed pull cannot leave raw rows in memory for longer.
SCRATCH_SECONDS = 900
COPY_NAME = re.compile(r"\d{8}T\d{6}-[0-9a-f]{6}")
RECORDINGS = "recordings.json"
UUID = re.compile("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")


def quoted(table):
    return '"' + (table if "." in table else "public." + table).replace(".", '"."') + '"'


def literal(value):
    return "'" + value.replace("'", "''") + "'"


@contextmanager
def orderly_end():
    """Let a closed terminal or a stop request run the cleanup, as Ctrl-C does."""
    ended = False

    def end(number, _):
        nonlocal ended
        # A repeated signal must not break the cleanup it has started.
        if not ended:
            ended = True
            raise SystemExit(f"Команда прервана сигналом {signal.Signals(number).name}")

    present = {number: signal.getsignal(number) for number in (signal.SIGTERM, signal.SIGHUP)}
    for number, handler in present.items():
        if handler != signal.SIG_IGN:
            signal.signal(number, end)
    try:
        yield
    finally:
        for number, handler in present.items():
            signal.signal(number, handler)


@contextmanager
def undisturbed():
    """Finish a return to the prior data whatever happens to the terminal. Children inherit this."""
    present = {number: signal.signal(number, signal.SIG_IGN) for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    try:
        for stream in (1, 2):
            try:
                # A closed terminal refuses every write, and Compose reports its progress there.
                os.write(stream, b"\n")
            except OSError:
                os.dup2(os.open(os.devnull, os.O_WRONLY), stream)
        yield
    finally:
        for number, handler in present.items():
            signal.signal(number, handler)


# The copy kept on this computer.

def current(directory):
    pointer = directory / "current.json"
    if not pointer.exists():
        raise SystemExit("Копии данных ещё нет. Сначала выполни ./stand data pull")
    copy = directory / json.loads(pointer.read_text())["directory"]
    try:
        point = backup.inspect(copy)
        if "recordings" in point and backup.digest(copy / RECORDINGS) != point["recordings"]:
            raise ValueError("Неверная контрольная сумма " + RECORDINGS)
    except (OSError, ValueError, KeyError) as error:
        raise SystemExit(f"Копия данных повреждена, повтори ./stand data pull: {error}") from None
    if point.get("sanitised") != SANITISED:
        raise SystemExit("Копия не обезличена текущими правилами. Повтори ./stand data pull")
    return copy, point


def source_settings(path):
    try:
        settings = json.loads(Path(path).read_text())
        host, project, objects = (settings[key] for key in ("ssh", "directory", "objects"))
        if (set(settings) != {"ssh", "directory", "objects"} or not re.fullmatch(r"[\w.@][\w.@-]*", host)
                or not all(Path(value).is_absolute() for value in (project, objects))):
            raise ValueError()
    except (ValueError, KeyError, TypeError):
        raise SystemExit("В описании источника нужны только ssh, directory и objects с абсолютными путями") from None
    return host, shlex.quote(project), shlex.quote(objects)


def recording_links(text):
    """Keep the fields the lesson page reads. A query in the address may hold a token."""
    try:
        links = {}
        for block, link in json.loads(text).items():
            address = urlsplit(link["url"])
            if (not UUID.fullmatch(block) or not UUID.fullmatch(link["material"])
                    or not re.fullmatch("[0-9a-f]{64}", link["digest"])
                    or address.scheme != "https" or not address.hostname):
                raise ValueError()
            links[block] = {key: link[key] for key in ("material", "digest", "seconds", "publishedAt") if key in link}
            links[block].update(url=f"https://{address.hostname}{address.path}", chapters=[
                dict(start=int(chapter["start"]), title=str(chapter["title"])) for chapter in link["chapters"]])
        return links
    except (ValueError, KeyError, TypeError, AttributeError):
        raise SystemExit("Список записей источника не читается, копия не создана") from None


def object_files(archive):
    """Read the entire archive and count its files."""
    count = 0
    with tarfile.open(archive) as items:
        for item in items:
            if not (item.isfile() or item.isdir()) or item.name.startswith("/") or ".." in Path(item.name).parts:
                raise SystemExit("В архиве файлов материалов есть недопустимый путь")
            if item.isfile():
                with items.extractfile(item) as stream:
                    while stream.read(1 << 20):
                        pass
                count += 1
    return count


@contextmanager
def scratch_database():
    """The raw data exists only in this container's memory, so removal erases it."""
    image = re.search(r"&postgres-image (\S+)", (ROOT / "compose.yaml").read_text())[1]

    def remove():
        subprocess.run(["docker", "rm", "-fv", SCRATCH], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def state(field):
        return subprocess.run(["docker", "inspect", "-f", "{{.State." + field + "}}", SCRATCH],
                              capture_output=True, text=True).stdout.strip() == "true"

    def out_of_memory():
        # The kernel may end one PostgreSQL process and leave the container running.
        killed = state("OOMKilled")
        events = subprocess.run(["docker", "exec", SCRATCH, "cat", "/sys/fs/cgroup/memory.events"],
                                capture_output=True, text=True).stdout
        return killed or bool(re.search(r"^oom_kill [1-9]", events, re.MULTILINE))

    # A killed pull may leave its container. The controller lock admits one pull.
    remove()
    started = time.monotonic()
    try:
        subprocess.run(["docker", "run", "-d", "--name", SCRATCH, "--network", "none", "--log-driver", "none",
                        "--tmpfs", "/var/lib/postgresql", "--memory", SCRATCH_MEMORY,
                        # Swap would write raw rows to the disk.
                        "--memory-swap", SCRATCH_MEMORY, "-e", "POSTGRES_USER=platform",
                        "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
                        # A process cannot kill the first one of its container, so PostgreSQL runs under init.
                        "--init", "--entrypoint", "timeout", image, "-s", "KILL", str(SCRATCH_SECONDS),
                        "docker-entrypoint.sh", "postgres"], check=True, stdout=subprocess.DEVNULL)
        for _ in range(60):
            if not state("Running"):
                raise SystemExit("Временная база для обезличивания остановилась")
            # The image's temporary setup server does not listen on TCP.
            if subprocess.run(["docker", "exec", SCRATCH, "pg_isready", "-h", "127.0.0.1", "-U", "platform"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
                break
            time.sleep(0.5)
        else:
            raise SystemExit("Временная база для обезличивания не запустилась")
        yield
    except (SystemExit, subprocess.CalledProcessError):
        if out_of_memory():
            raise SystemExit(f"Временной базе не хватило памяти ({SCRATCH_MEMORY}), копия не создана. "
                             "Увеличь SCRATCH_MEMORY в tools/stand_data.py") from None
        if time.monotonic() - started >= SCRATCH_SECONDS:
            raise SystemExit(f"Обезличивание не уложилось в {SCRATCH_SECONDS} секунд, копия не создана") from None
        raise
    finally:
        remove()


def scratch_sql(statement):
    result = subprocess.run(["docker", "exec", "-i", SCRATCH, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                             "-v", "VERBOSITY=terse", "-U", "platform", "-d", "platform"],
                            input=statement, text=True, capture_output=True)
    if result.returncode:
        reason = re.search(r"ERROR: +(.*)", result.stderr)
        raise SystemExit("Обезличивание остановлено, копия не создана. " + (reason[1] if reason else ""))
    return result.stdout.strip()


# Sanitising.

def classified_columns():
    """Return the source columns by table, or refuse storage that has no rule."""
    if scratch_sql("SELECT EXISTS(SELECT FROM pg_largeobject_metadata) OR EXISTS(SELECT FROM pg_class c "
                   "JOIN pg_namespace n ON n.oid=relnamespace WHERE relkind IN ('m','f','p') "
                   "AND nspname NOT IN ('pg_catalog','information_schema'))") != "f":
        raise SystemExit("В источнике есть хранилище без правил обезличивания, копия не создана")
    rows = json.loads(scratch_sql("""SELECT coalesce(json_agg(json_build_array(
        CASE table_schema WHEN 'public' THEN table_name ELSE table_schema||'.'||table_name END,column_name,data_type)),'[]')
        FROM information_schema.tables LEFT JOIN information_schema.columns USING(table_schema,table_name)
        WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')"""))
    columns, unknown = {}, set()
    for table, column, kind in rows:
        columns.setdefault(table, set()).add(column)
        if table in WIPED:
            continue
        if table not in KEPT:
            unknown.add(table)
        elif column not in KEPT[table] and (kind not in SAFE_TYPES or SENSITIVE.search(column)):
            unknown.add(f"{table}.{column}")
    if unknown:
        raise SystemExit("Нет правил обезличивания: " + ", ".join(sorted(unknown))
                         + ". Дополни tools/stand_data_rules.py. Копия не создана")
    return columns


def replacement(column, rule):
    column = f'"{column}"'
    if rule in (EMAIL, TELEGRAM, PAYMENT):
        return f"pg_temp.mask('{rule}',{column})"
    if rule == SUBJECT:
        return f"CASE WHEN {column} LIKE 'bot:%' THEN 'bot:'||pg_temp.mask('telegram',substr({column},5)) ELSE {column} END"
    if rule == BOT:
        return f"pg_temp.local_bot({column})"
    if rule == POST:
        return (f"CASE WHEN jsonb_typeof({column}#>'{{target,recipients}}')='array' THEN "
                f"jsonb_set({column},'{{target,recipients}}',(SELECT coalesce(jsonb_agg(pg_temp.mask('telegram',id) "
                f"ORDER BY place),'[]') FROM jsonb_array_elements_text({column}#>'{{target,recipients}}') "
                f"WITH ORDINALITY list(id,place))) ELSE {column} END")
    if rule == NEWS:
        return (f"CASE WHEN {column}#>'{{approval,audienceDigest}}' IS NULL THEN {column} "
                f"ELSE jsonb_set({column},'{{approval,audienceDigest}}',to_jsonb(repeat('0',64))) END")
    return str(rule)


def sanitise_sql(columns):
    rules = {table: {column: rule for column, rule in KEPT[table].items() if column in present}
             for table, present in columns.items() if table in KEPT}
    wiped = [table for table in columns if table in WIPED]
    sql = ["""BEGIN;
SET LOCAL session_replication_role=replica;
CREATE TEMP SEQUENCE stand_in;
CREATE TEMP TABLE leaks(place text);
CREATE TEMP TABLE accounts AS SELECT u.id,lower(u.email) AS email,u.email AS exact,k.kept,
  row_number() OVER (PARTITION BY k.kept ORDER BY u."createdAt",u.id) AS number
  FROM identity."user" u CROSS JOIN LATERAL (SELECT u.id IN (SELECT user_id FROM identity.author)
    OR (u.id='local-learner' AND u.email='learner@example.test') AS kept) k;
CREATE TEMP TABLE masks(kind text, raw text, fake text NOT NULL, PRIMARY KEY(kind,raw));
INSERT INTO masks SELECT 'email',email,CASE WHEN kept THEN exact ELSE 'student-'||number||'@%s' END
  FROM accounts WHERE email IS NOT NULL ORDER BY kept DESC ON CONFLICT DO NOTHING;
CREATE FUNCTION pg_temp.mask(sort text, value text) RETURNS text LANGUAGE sql AS $$
  SELECT fake FROM masks WHERE kind=sort AND raw=CASE sort WHEN 'email' THEN lower(value) ELSE value END $$;
CREATE TEMP TABLE audience AS SELECT bot FROM activity.contact GROUP BY bot ORDER BY count(*) DESC,bot LIMIT 1;
CREATE FUNCTION pg_temp.local_bot(value text) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN value=(SELECT bot FROM audience) THEN 'controlled'
    WHEN value='controlled' THEN 'source-controlled' ELSE value END $$;""" % STAND_IN]
    # Telegram numbers here lie above its 52-bit range and below the last integer JavaScript keeps exact.
    fakes = {EMAIL: f"'contact-'||nextval('stand_in')||'@{STAND_IN}'",
             TELEGRAM: "(8000000000000000+nextval('stand_in'))::text", PAYMENT: "'copy-'||nextval('stand_in')"}
    for table, present in columns.items():
        for column, rule in (WIPED.get(table) or KEPT.get(table) or {}).items():
            if column not in present or rule not in (*fakes, SUBJECT, POST):
                continue
            value, where, source = f'"{column}"', f'"{column}" IS NOT NULL', quoted(table)
            if rule == EMAIL:
                value = f"lower({value})"
            elif rule == SUBJECT:
                value, where, rule = f"substr({value},5)", f"{value} LIKE 'bot:%'", TELEGRAM
            elif rule == POST:
                chosen = f"{value}#>'{{target,recipients}}'"
                source += f",jsonb_array_elements_text(CASE jsonb_typeof({chosen}) WHEN 'array' THEN {chosen} ELSE '[]' END) person"
                value, where, rule = "person", "true", TELEGRAM
            sql.append(f"INSERT INTO masks SELECT '{rule}',raw,{fakes[rule]} FROM (SELECT DISTINCT {value} AS raw "
                       f"FROM {source} WHERE {where}) found ON CONFLICT DO NOTHING;")
    sql += [f"DELETE FROM {quoted(table)};" for table in wiped]
    sql += [f"DELETE FROM {quoted(table)} WHERE {where};" for table, where in REMOVED_ROWS.items() if table in columns]
    for table, chosen in rules.items():
        changes = [f'"{column}"={replacement(column, rule)}' for column, rule in chosen.items()
                   if rule not in (KEEP, CONTENT)]
        if changes:
            sql.append(f"UPDATE {quoted(table)} SET {','.join(changes)};")
    sql += verification_sql(rules)
    # Deletion ran without foreign keys. Enforcing them again checks every row.
    sql.append("""SET LOCAL session_replication_role=origin;
DO $$ DECLARE link record; BEGIN
  FOR link IN SELECT conrelid::regclass AS place,conname FROM pg_constraint WHERE contype='f' AND conenforced LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I NOT ENFORCED',link.place,link.conname);
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I ENFORCED',link.place,link.conname);
  END LOOP;
END $$;
COMMIT;""")
    return "\n".join(sql)


def verification_sql(rules):
    """Search the result for every collected identifier. Report places, never values."""
    checks = ["""CREATE TEMP TABLE traces AS SELECT DISTINCT lower(m.raw) AS raw,m.raw ~ '^[0-9]+$' AS digits FROM masks m
  WHERE length(m.raw)>=5 AND m.raw !~ '@example[.]test$'
  AND NOT EXISTS (SELECT FROM accounts a WHERE a.kept AND a.email=m.raw);"""]
    for table, chosen in rules.items():
        checks.append(f"INSERT INTO leaks SELECT {literal(table)} WHERE EXISTS (SELECT FROM "
                      f"(SELECT lower(source::text) AS line FROM {quoted(table)} source) r JOIN traces t "
                      "ON strpos(r.line,t.raw)>0 AND (NOT t.digits OR r.line ~ ('(^|[^0-9])'||t.raw||'([^0-9]|$)')));")
        for column, rule in chosen.items():
            if rule not in (CONTENT, POST, NEWS):
                checks.append(
                    f"INSERT INTO leaks SELECT {literal(table + '.' + column)} WHERE EXISTS (SELECT FROM {quoted(table)},"
                    f"regexp_matches(lower(\"{column}\"::text),'[a-z0-9._%+-]+@[a-z0-9.-]+[.][a-z]+','g') found "
                    "WHERE found[1] !~ '[@.]example[.]test$' AND found[1] NOT IN "
                    "(SELECT email FROM accounts WHERE kept AND email IS NOT NULL));")
    fields = "|".join(PERSONAL_FIELDS)
    for table, chosen in rules.items():
        for column in chosen:
            # An identifier absent from every table of contacts is known only by its field.
            checks.append(
                f"INSERT INTO leaks SELECT {literal(table + '.' + column)} WHERE EXISTS (SELECT FROM {quoted(table)},"
                f"""jsonb_path_query(to_jsonb("{column}"),'lax $.** ? (@.type()=="object").keyvalue()') field """
                f"WHERE lower(field->>'key') ~ '^({fields})$' AND "
                f"regexp_replace(field->>'value','8[0-9]{{15}}|[a-z0-9-]+@{re.escape(STAND_IN)}','','g') "
                "~ '(^|[^0-9a-f-])[1-9][0-9]{4,}([^0-9a-f-]|$)|@');")
    keys = ",".join(map(literal, JOURNAL_KEYS))
    checks.append("INSERT INTO leaks SELECT 'activity.event: '||key FROM activity.event,jsonb_object_keys(objects) key "
                  f"WHERE key NOT IN ({keys});")
    checks.append("""DO $$ DECLARE found text; BEGIN
  SELECT string_agg(DISTINCT place,', ') INTO found FROM leaks;
  IF found IS NOT NULL THEN RAISE EXCEPTION 'Остались следы личных данных: %',found; END IF;
END $$;""")
    return checks


def pull(config, directory):
    with orderly_end():
        return create_copy(config, directory)


def create_copy(config, directory):
    host, project, objects = source_settings(config)
    os.umask(0o077)
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)

    def remote(command):
        return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host, command]

    pointer = directory / "current.json"
    kept = json.loads(pointer.read_text())["directory"] if pointer.exists() else None

    def remove_copies(present):
        # STAND_DATA_DIR may hold other directories.
        for copy in directory.iterdir():
            if copy.name != present and COPY_NAME.fullmatch(copy.name) and copy.is_dir() and not copy.is_symlink():
                shutil.rmtree(copy, ignore_errors=True)

    remove_copies(kept)
    created = datetime.now(timezone.utc)
    stage = directory / f"{created:%Y%m%dT%H%M%S}-{secrets.token_hex(3)}"
    stage.mkdir(mode=0o700)
    try:
        answer = subprocess.run(remote(f"cd {project} && docker compose exec -T api printenv REVISION"),
                                stdout=subprocess.PIPE, text=True)
        revision = answer.stdout.strip()
        if answer.returncode or not re.fullmatch("[0-9a-f]{40}", revision):
            raise SystemExit("Источник не сообщил свою ревизию, копия не создана")
        with scratch_database():
            with subprocess.Popen(
                    remote(f"cd {project} && docker compose exec -T postgres pg_dump -U platform -d platform -Fc"),
                    stdout=subprocess.PIPE) as dump:
                try:
                    # Its errors may quote a row, so they stay hidden.
                    restored = subprocess.run(["docker", "exec", "-i", SCRATCH, "pg_restore", "--exit-on-error",
                                               "--no-owner", "--no-acl", "-U", "platform", "-d", "platform"],
                                              stdin=dump.stdout, stderr=subprocess.DEVNULL)
                    dump.stdout.close()
                    dump.wait()
                except BaseException:
                    # An interrupted pull does not wait for a silent source.
                    dump.kill()
                    raise
            if dump.returncode or restored.returncode:
                raise SystemExit("Не удалось прочитать базу источника, копия не создана")
            scratch_sql(sanitise_sql(classified_columns()))
            with (stage / "database.dump").open("xb") as target:
                subprocess.run(["docker", "exec", SCRATCH, "pg_dump", "-U", "platform", "-Fc", "platform"],
                               stdout=target, check=True)
        # A database row refers only to an already written immutable object.
        with (stage / "objects.tar").open("xb") as target:
            if subprocess.run(remote(f"tar -C {objects} -cf - ."), stdout=target).returncode:
                raise SystemExit("Не удалось прочитать файлы материалов, копия не создана")
        try:
            files = object_files(stage / "objects.tar")
        except tarfile.TarError:
            raise SystemExit("Архив файлов материалов не читается, копия не создана") from None
        # An unset variable is an ordinary source, a failed connection is not.
        answer = subprocess.run(remote(f"cd {project} && docker compose exec -T web "
                                       "sh -c 'printenv STAND_RECORDING_LINKS || :'"),
                                stdout=subprocess.PIPE, text=True)
        if answer.returncode:
            raise SystemExit("Не удалось прочитать список записей источника, копия не создана")
        links = recording_links(answer.stdout) if answer.stdout.strip() else {}
        manifest = dict(format=1, revision=revision, created=created.isoformat(), sanitised=SANITISED, objects=files,
                        files={name: backup.digest(stage / name) for name in backup.FILES})
        if links:
            (stage / RECORDINGS).write_text(json.dumps(links, ensure_ascii=False))
            manifest["recordings"] = backup.digest(stage / RECORDINGS)
        (stage / "backup.json").write_text(json.dumps(manifest))
        temporary = directory / "current.tmp"
        temporary.write_text(json.dumps(dict(directory=stage.name)))
        temporary.replace(pointer)
    except BaseException:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    remove_copies(stage.name)
    return dict(created=manifest["created"], revision=revision, objects=files, recordings=len(links),
                directory=str(stage))


# Loading into a stand.

def recording_environment(state, name):
    directory = Path(state["snapshot"]).parent / name
    return dict(STAND_RECORDING_LINKS=(directory / RECORDINGS).read_text(), STAND_RECORDING_FILES=str(directory / "files"))


def prepare_recordings(copy, state):
    """Give every linked block the committed stand-in. The source files are never copied."""
    if not (copy / RECORDINGS).exists():
        return None
    directory = Path(state["snapshot"]).parent / ("recordings-" + secrets.token_hex(4))
    files = directory / "files"
    files.mkdir(parents=True)
    shutil.copy(copy / RECORDINGS, directory)
    for kind in ("mp4", "jpg"):
        original = files / ("stand-in." + kind)
        shutil.copyfile(Path(state["snapshot"]) / "tools/stand_recording" / original.name, original)
        # Readable by the non-root web process through its read-only bind mount.
        original.chmod(0o644)
        for block in json.loads((copy / RECORDINGS).read_text()):
            (files / f"{block}.{kind}").hardlink_to(original)
    files.chmod(0o755)
    return directory.name


def remove_recordings(state, kept):
    for directory in Path(state["snapshot"]).parent.glob("recordings-*"):
        if directory.name != (kept or {}).get("recordings"):
            shutil.rmtree(directory)


class Databases:
    """The own data and a copy side by side. A copy carries its description in its own comment, so an
    interruption at any moment leaves no doubt which database is which."""

    def __init__(self, state, compose, lock):
        self.state, self.compose, self.lock = state, compose, lock

    def sql(self, statement, database="platform"):
        return self.compose(self.state, "exec", "-T", "postgres", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                            "-U", "platform", "-d", database, "-c", statement, capture=True)

    def copy(self):
        """Describe the copy a running stand uses, or return None for its own data."""
        comment = self.sql("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='platform'",
                           "postgres").strip()
        return json.loads(comment) if comment else None

    def prepare(self, data):
        self.drop("platform_incoming")
        self.sql("CREATE DATABASE platform_incoming", "postgres")
        self.sql(f"COMMENT ON DATABASE platform_incoming IS {literal(json.dumps(data))}", "postgres")

    def drop(self, name):
        self.sql(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)", "postgres")

    def swap(self):
        self.rename(("platform", "platform_previous"), ("platform_incoming", "platform"))

    def set_aside(self):
        return self.sql("SELECT count(*) FROM pg_database WHERE datname='platform_previous'", "postgres").strip() == "1"

    def unfinished(self):
        """An interrupted load leaves one of its two databases beside the present one."""
        return self.sql("SELECT count(*) FROM pg_database WHERE datname IN ('platform_incoming','platform_previous')",
                        "postgres").strip() != "0"

    def put_back(self):
        """Return the data a swap has set aside, if it is still there."""
        if not self.set_aside():
            return False
        self.drop("platform_incoming")
        self.rename(("platform", "platform_incoming"), ("platform_previous", "platform"))
        self.drop("platform_incoming")
        return True

    def rename(self, *pairs):
        self.sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname LIKE 'platform%'", "postgres")
        # One implicit transaction covers the whole -c string.
        self.sql(";".join(f"ALTER DATABASE {old} RENAME TO {new}" for old, new in pairs), "postgres")


def stop_application(state, compose, lock):
    compose(state, "stop", "web", *([] if state.get("light") else ["telegram", "worker"]), "api", lock=lock)


def put_back(state, compose, lock, remember):
    """Finish an interrupted load of a stand whose application may not start."""
    with orderly_end():
        compose(state, "up", "-d", "--wait", "postgres", lock=lock)
        databases = Databases(state, compose, lock)
        if not databases.set_aside():
            return False
        stop_application(state, compose, lock)
        databases.put_back()
        remember(databases.copy())
        return True


def load(directory, state, compose, lock, remember, start):
    with orderly_end():
        return replace_data(directory, state, compose, lock, remember, start)


def replace_data(directory, state, compose, lock, remember, start):
    copy, point = current(directory)
    databases = Databases(state, compose, lock)
    if state.get("data") and not databases.copy() and not databases.unfinished():
        kept = Path(state["snapshot"]).parent / "data-backup"
        raise SystemExit("В стенде копия без отметки, её загрузила прежняя версия команды. "
                         + (f"Твои прежние данные лежат в {kept}, ./stand clean удалит и их. "
                            "Сначала скопируй этот каталог, затем в" if kept.exists() else "В")
                         + "ыполни ./stand clean и повтори загрузку")
    try:
        # A record written after the backup would be lost by the swap.
        stop_application(state, compose, lock)
        # Only an interrupted load leaves this database. It holds the data to save, the present one is a copy.
        if databases.put_back():
            # The record still described the copy. Another interruption must find own data named so.
            remember(databases.copy())
        saved = back_up(state, compose, lock, databases.copy())
        recordings = prepare_recordings(copy, state)
        data = dict(created=point["created"], revision=point["revision"],
                    loaded=datetime.now(timezone.utc).isoformat(), **({"recordings": recordings} if recordings else {}))
        databases.prepare(data)
        with (copy / "database.dump").open("rb") as dump:
            compose(state, "exec", "-T", "postgres", "pg_restore", "--exit-on-error", "--no-owner", "--no-acl",
                    "-U", "platform", "-d", "platform_incoming", stdin=dump, lock=lock)
        modules = Path(state["snapshot"]) / "apps/server/modules"
        known = {str(path.relative_to(modules)) for path in modules.glob("*/migrations/*.sql")}
        applied = set(databases.sql("SELECT name FROM platform_migrations", "platform_incoming").splitlines())
        if applied - known:
            raise SystemExit("Копия новее рабочей ветки. Добавь в ветку свежий main и повтори")
        compose(state, "run", "--rm", "-T", "--no-deps", "-e", "PGDATABASE=platform_incoming", "migrate", lock=lock)
        confirm_sanitised(databases.sql)
        # Objects are immutable and named by UUID. Adding them keeps the present files.
        with (copy / "objects.tar").open("rb") as archive:
            compose(state, "run", "--rm", "-T", "--no-deps", "api", "tar", "-C", OBJECTS, "-xf", "-",
                    stdin=archive, lock=lock)
        # Record the copy first. An interrupted swap must still refuse external providers.
        remember(data)
        databases.swap()
        status = start()
        if status["telegramMode"] != "controlled" or status["mailMode"] != "local":
            raise SystemExit("Стенд с копией данных подключён к внешней почте или Telegram")
    except BaseException:
        with undisturbed():
            print("Копия не загружена, возвращаю прежние данные. Если возврат не удастся, "
                  "повтори ./stand data load: он начнёт с возврата", file=sys.stderr)
            stop_application(state, compose, lock)
            if not databases.put_back():
                databases.drop("platform_incoming")
            remember(databases.copy())
            start()
            remove_recordings(state, state["data"])
        raise
    databases.drop("platform_previous")
    remove_recordings(state, state["data"])
    return dict(status, backup=str(saved) if saved else None)


def back_up(state, compose, lock, copied):
    """Save the own database and files of a stopped stand. Return only after reading both back."""
    target = Path(state["snapshot"]).parent / "data-backup"
    if copied:
        # The own data was saved before the first copy. A copy must not take its place.
        return target if target.exists() else None
    fresh = target.with_name("data-backup.new")
    shutil.rmtree(fresh, ignore_errors=True)
    backup.create(fresh, state, compose, lock, stopped=True)
    backup.inspect(fresh)
    with (fresh / "database.dump").open("rb") as dump:
        compose(state, "exec", "-T", "postgres", "pg_restore", "-f", "/dev/null", stdin=dump, lock=lock)
    present = compose(state, "run", "--rm", "-T", "--no-deps", "api", "sh", "-c", f"find {OBJECTS} -type f | wc -l",
                      capture=True)
    try:
        complete = object_files(fresh / "objects.tar") == int(present)
    except tarfile.TarError:
        complete = False
    if not complete:
        raise SystemExit("Резервная копия файлов неполная. Данные стенда не изменены")
    shutil.rmtree(target, ignore_errors=True)
    fresh.rename(target)
    return target


def confirm_sanitised(sql):
    private = [table for table in WIPED if table.startswith("identity.")]
    rows = "+".join(f"(SELECT count(*) FROM {quoted(table)})" for table in private)
    found = sql(f"""SELECT {rows}+(SELECT count(*) FROM identity."user" WHERE email !~ '[@.]example[.]test$'
        AND id NOT IN (SELECT user_id FROM identity.author))""", "platform_incoming")
    if found != "0":
        raise SystemExit("Копия не прошла проверку обезличивания. Данные стенда не изменены")
