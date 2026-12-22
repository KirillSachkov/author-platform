"""Switch the release on the production host. tools/deploy.py streams this file over ssh.

Standard library only. The private compose.yaml is never edited: a release is one generated
compose.override.yaml, which `docker compose` reads by itself in that directory. Nothing here
prints settings: they contain secrets.
"""
import contextlib
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import time
import traceback
from urllib.request import urlopen

INSIDE = ("api", "web")
ENTRANCE = ("worker", "telegram", "bridge")  # From here on somebody can write or receive a message.
SERVICES = INSIDE + ENTRANCE
REMOVED_SETTINGS = ("STAND_SERVER_PREVIEW",)
OVERRIDE = "compose.override.yaml"
KEEP_RECORDS = 5
FREE_BYTES = 3 * 2**30
WAIT_SECONDS = 60
OCI_REVISION = "org.opencontainers.image.revision"

# Runs in the api container. The certificate is checked by the public request through the proxy.
PROBE = """
const lib={http:require('node:http'),https:require('node:https')};
const ask=([name,method,url,body])=>new Promise(done=>{
  const target=new URL(url);
  const headers=body?{Origin:target.origin,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}:{};
  const request=lib[target.protocol.slice(0,-1)].request(target,{method,headers,rejectUnauthorized:false,timeout:5000},
    reply=>{reply.resume();reply.on('end',()=>done([name,reply.statusCode]))});
  request.on('timeout',()=>request.destroy(new Error('timeout')));
  request.on('error',error=>done([name,error.code||error.message]));
  request.end(body);
});
Promise.all(JSON.parse(process.argv[1]).map(ask)).then(all=>console.log(JSON.stringify(all)));
"""


class Failure(Exception):
    """A reason to show the operator."""


def say(text):
    print(datetime.datetime.now().strftime("%H:%M:%S ") + text, flush=True)


def save(path, value):
    """Survive a power loss: the journal decides what to do with the database."""
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("w") as file:
        file.write(value if isinstance(value, str) else json.dumps(value, indent=2))
        file.flush()
        os.fsync(file.fileno())
    temporary.replace(path)
    sync(path.parent)


def sync(directory):
    descriptor = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


class Host:
    def __init__(self, directory, origin):
        self.directory, self.origin = Path(directory), origin
        self.releases = self.directory / "releases"
        self.lock = None
        self.env = {name: value for name, value in os.environ.items() if not name.startswith("COMPOSE_")}

    # Commands

    def run(self, *command, check=True, timeout=600, **streams):
        """A surviving child keeps the lock, so a killed script cannot race with its own command."""
        streams = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE, **streams}
        try:
            result = subprocess.run(command, cwd=self.directory, env=self.env, timeout=timeout,
                                    pass_fds=(self.lock,) if self.lock is not None else (), **streams)
        except subprocess.TimeoutExpired:
            raise Failure("Не дождались команды " + " ".join(command[:3])) from None
        if check and result.returncode:
            raise Failure("Ошибка команды " + " ".join(command[:3]) + ": "
                          + (result.stderr or b"").decode(errors="replace").strip()[-1500:])
        return result

    def text(self, *command, **options):
        return self.run(*command, **options).stdout.decode().strip()

    def compose(self, *arguments, files=(), **options):
        return self.run("docker", "compose", *(part for file in files for part in ("-f", str(file))), *arguments, **options)

    def config(self, *files):
        return json.loads(self.compose("config", "--format", "json", files=files).stdout)

    # The running installation

    def containers(self):
        """Service name to `docker inspect`, without one-off containers."""
        for _ in range(10):
            ids = self.text("docker", "ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + self.project,
                            "--filter", "label=com.docker.compose.oneoff=False").split()
            if not ids:
                return {}
            reply = self.run("docker", "inspect", *ids, check=False)
            if reply.returncode == 0:
                return {item["Config"]["Labels"]["com.docker.compose.service"]: item for item in json.loads(reply.stdout)}
            time.sleep(0.3)  # A running release replaced a container between the two commands.
        raise Failure("Не удалось прочитать контейнеры")

    @property
    def project(self):
        if not hasattr(self, "_config"):
            self._config = self.config("compose.yaml")
        return self._config["name"]

    @property
    def base(self):
        return self.project and self._config["services"]

    @property
    def database(self):
        settings = self.base["postgres"]["environment"]
        return settings["POSTGRES_USER"], settings["POSTGRES_DB"]

    def psql(self, *statements, database=None, **options):
        user, name = self.database
        return self.compose("exec", "-T", "postgres", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", user, "-d", database or name,
                            *(part for statement in statements for part in ("-c", statement)), **options).stdout.decode().strip()

    @staticmethod
    def versions(containers):
        """Bridge had no REVISION before the first release: it shares an image with a service that has one."""
        own = {name: dict(line.split("=", 1) for line in item["Config"]["Env"]).get("REVISION")
               for name, item in containers.items() if name in SERVICES}
        by_image = {containers[name]["Image"]: revision for name, revision in own.items() if revision}
        return {name: revision or by_image.get(containers[name]["Image"]) for name, revision in own.items()}

    # Records

    def state(self):
        path = self.releases / "state.json"
        return json.loads(path.read_text()) if path.exists() else dict(current=None, operation=None)

    def set_state(self, **change):
        value = dict(self.state(), **change)
        save(self.releases / "state.json", value)
        return value

    def phase(self, phase):
        self.set_state(operation=dict(self.state()["operation"], phase=phase))

    def record(self, name):
        path = self.releases / str(name) / "record.json"
        return json.loads(path.read_text()) if name and path.exists() else None

    def write_record(self, record):
        directory = self.releases / record["id"]
        directory.mkdir(mode=0o700, exist_ok=True)
        save(directory / "record.json", record)

    def problems(self):
        """Reasons not to touch this installation."""
        found = []
        if not (self.directory / "compose.yaml").is_file():
            return ["На сервере нет compose.yaml"]
        dotenv = self.directory / ".env"
        if dotenv.exists() and re.search(r"^\s*(?:export\s+)?COMPOSE_", dotenv.read_text(), re.MULTILINE):
            found.append("Файл .env уже меняет настройки Compose")
        if (self.directory / "compose.override.yml").exists():
            found.append("В каталоге есть чужой compose.override.yml")
        path = self.directory / OVERRIDE
        state = self.state()
        if state["operation"] is None:
            expected = self.releases / state["current"] / OVERRIDE if state["current"] else None
            expected = expected.read_text() if expected and expected.exists() else None
            if (path.read_text() if path.exists() else None) != expected:
                found.append(f"Файл {OVERRIDE} изменён вручную")
        missing = {*SERVICES, "postgres"} - set(self.base)
        if missing:
            return [*found, "В compose.yaml нет сервисов: " + ", ".join(sorted(missing))]
        running = self.containers()
        if not running.get("postgres", {}).get("State", {}).get("Running"):
            found.append("PostgreSQL не работает")
        if state["operation"] is None:
            wanted = self.config()["services"]
            for name in SERVICES:
                item = running.get(name)
                if not item:
                    found.append(f"Нет контейнера {name}")
                    continue
                environment = dict(line.split("=", 1) for line in item["Config"]["Env"])
                revision = (wanted[name].get("environment") or {}).get("REVISION")
                if item["Config"]["Image"] != wanted[name]["image"] or environment.get("REVISION") != revision:
                    found.append(f"Контейнер {name} запущен не из текущих настроек")
        size = int(self.psql("SELECT pg_database_size(current_database())")) if not found else 0
        if shutil.disk_usage(self.directory).free < FREE_BYTES + 4 * size:
            found.append("Мало места на диске")
        return found

    def busy(self):
        try:
            with (self.releases / "lock").open() as file:
                fcntl.flock(file, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except FileNotFoundError:
            return False
        except BlockingIOError:
            return True
        return False

    def facts(self, image=None, digest=None):
        state = self.state()
        brief = lambda record: record and {key: record[key] for key in ("id", "revision", "digest")}
        current, operation, busy = self.record(state["current"]), state["operation"], self.busy()
        # A running release moves settings and databases: only its progress can be told.
        problems = [] if busy else self.problems()
        containers = self.containers() if (self.directory / "compose.yaml").is_file() else {}
        versions = self.versions(containers)
        previous = operation["from"] if operation and operation["phase"] == "open" else current and current["previous"]
        return dict(
            busy=busy, problems=problems,
            services={name: dict(revision=versions[name], running=containers[name]["State"]["Running"]) for name in versions},
            migrations=self.psql("SELECT name FROM platform_migrations").splitlines()
            if not busy and containers.get("postgres", {}).get("State", {}).get("Running") else [],
            current=brief(current), previous=brief(self.record(previous)),
            operation=operation and dict(kind=operation["kind"], phase=operation["phase"],
                                         revision=self.record(operation["to"])["revision"]),
            downtime=current and current.get("downtime"), image=bool(digest) and self.has_image(f"{image}@{digest}"))

    # Images

    def has_image(self, reference):
        return self.run("docker", "image", "inspect", reference, check=False).returncode == 0

    def own_image(self, reference):
        """Write ownership down first: an interrupted download still belongs to this tool."""
        path = self.releases / "images.json"
        owned = json.loads(path.read_text()) if path.exists() else []
        if reference not in owned and not self.has_image(reference):
            save(path, [*owned, reference])

    def check_image(self, reference, revision=None):
        image, = json.loads(self.run("docker", "image", "inspect", reference).stdout)
        digest = reference.split("@")[1]
        actual = (image.get("Descriptor") or {}).get("digest")
        if digest != actual and not any(item.endswith("@" + digest) for item in image.get("RepoDigests") or []):
            raise Failure("На сервере оказался образ с другим digest")
        if revision and (image["Config"].get("Labels") or {}).get(OCI_REVISION) != revision:
            raise Failure("Образ собран из другого коммита")

    def load(self, image, digest):
        reference = f"{image}@{digest}"
        self.own_image(reference)
        self.run("docker", "image", "load", stdin=0, timeout=1800)
        self.check_image(reference)
        say("Образ передан, digest совпал")

    # Database

    def dump(self, path):
        user, name = self.database
        partial = path.with_name(path.name + ".partial")
        with partial.open("wb") as file:
            self.compose("exec", "-T", "postgres", "pg_dump", "-U", user, "-Fc", name, stdout=file)
            file.flush()
            os.fsync(file.fileno())
        with partial.open("rb") as file:
            self.compose("exec", "-T", "postgres", "pg_restore", "-l", stdin=file)
        partial.replace(path)
        sync(path.parent)

    def drop(self, name):
        self.psql(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)', database="postgres")

    def restore_as(self, name, path):
        self.drop(name)
        self.psql(f'CREATE DATABASE "{name}" TEMPLATE template0', database="postgres")
        with path.open("rb") as file:
            self.compose("exec", "-T", "postgres", "pg_restore", "-U", self.database[0], "-d", name,
                         "--single-transaction", "--exit-on-error", stdin=file)

    def return_database(self, path):
        """The restored copy replaces the working database in one transaction, after it proved readable."""
        name = self.database[1]
        copy, broken = name + "_returned", name + "_replaced"
        self.restore_as(copy, path)
        self.drop(broken)
        self.psql(f'ALTER DATABASE "{name}" WITH ALLOW_CONNECTIONS false',
                  f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{name}'",
                  f'BEGIN; ALTER DATABASE "{name}" RENAME TO "{broken}"; ALTER DATABASE "{copy}" RENAME TO "{name}"; COMMIT',
                  database="postgres")
        self.drop(broken)

    def remove_helpers(self):
        for helper in ("files", "migrate"):
            self.run("docker", "rm", "-f", f"{self.project}-release-{helper}", check=False)

    def migrate(self, directory, database):
        """migrate.sh and the migrations come from the image itself. PostgreSQL trusts its own loopback."""
        postgres = self.containers()["postgres"]
        result = self.run("docker", "run", "--rm", "--name", self.project + "-release-migrate",
                          "--network", "container:" + postgres["Id"], "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=" + self.database[0],
                          "-e", "PGDATABASE=" + database, "-v", f"{directory}/migrations:/source/apps/server/modules:ro",
                          "-v", f"{directory}/migrate.sh:/migrate.sh:ro", "--entrypoint", "/bin/sh", postgres["Image"], "/migrate.sh",
                          check=False)
        if result.returncode:
            raise Failure("Миграция не прошла: " + result.stderr.decode(errors="replace").strip()[-1500:])

    # Health

    def scheme(self):
        return "https" if (self.base["web"].get("environment") or {}).get("STAND_TLS") == "1" else "http"

    def installed(self):
        """What identifies the container of each service: its image and the version in its settings."""
        return {name: dict(imageId=item["Image"], environment=dict(line.split("=", 1) for line in item["Config"]["Env"]).get("REVISION"))
                for name, item in self.containers().items() if name in SERVICES}

    def foreign(self, record, names):
        actual = self.installed()
        return [name + " создан из другого образа или с другой версией" for name in names if actual.get(name) != record["services"][name]]

    def refusals(self, record, names):
        """What still differs from a working release. An empty list means every check passed."""
        containers = self.containers()
        wrong = [name + " не работает" for name in names if name not in containers
                 or not containers[name]["State"]["Running"] or containers[name]["State"].get("Restarting")]
        wrong = wrong or self.foreign(record, names)
        if wrong:
            return wrong
        web = self.scheme() + "://web:8080"
        questions = {"главная": (200, "GET", web + "/", None), "кабинет автора для гостя": (401, "GET", web + "/author", None)}
        if record["digest"]:
            questions["смена роли"] = (404, "POST", web + "/api/v1/auth/local-role", '{"role":"author"}')
        for name in names:
            address = (self.scheme() if name in ("web", "bridge") else "http") + f"://{name}:8080/health"
            # A process answers 503 when its version differs from api, as in an installation made by hand.
            matches = record["services"]["web" if name == "bridge" else name]["environment"] == record["services"]["api"]["environment"]
            questions[name] = (200 if matches else 503, "GET", address, None)
        reply = self.compose("exec", "-T", "api", "node", "-e", PROBE,
                             json.dumps([[name, *question[1:]] for name, question in questions.items()]), check=False, timeout=60)
        if reply.returncode:
            return ["api не отвечает"]
        return [f"{name}: ответ {answer} вместо {questions[name][0]}" for name, answer in json.loads(reply.stdout)
                if answer != questions[name][0]]

    def public_refusals(self, record):
        try:
            with urlopen(self.origin + "/api/v1/stand", timeout=10) as reply:
                version = json.load(reply).get("revision")
        except (OSError, ValueError, AttributeError) as error:
            return ["публичный адрес не отвечает: " + type(error).__name__]
        return [] if version == record["services"]["api"]["environment"] else ["публичный адрес сообщает другую версию"]

    def check(self, record, names=SERVICES, public=True, seconds=WAIT_SECONDS):
        """Two passes in a row over the same processes, so a crash loop does not look healthy."""
        deadline, seen, restarts = time.monotonic() + seconds, None, {}
        while True:
            for name, item in self.containers().items():
                if name in names and item["RestartCount"] - restarts.setdefault(name, item["RestartCount"]) >= 3:
                    raise Failure(f"Проверка не прошла: {name} падает после запуска")
            wrong = self.refusals(record, names) or (self.public_refusals(record) if public else [])
            started = None if wrong else {name: self.containers()[name]["State"]["StartedAt"] for name in names}
            if started and started == seen:
                return
            seen = started
            if time.monotonic() > deadline:
                raise Failure("Проверка не прошла: " + "; ".join(wrong or ["процессы перезапускаются"]))
            time.sleep(1)

    # Switching

    def stop(self):
        # The processes have no SIGTERM handler: the pause only lets the work already accepted end.
        self.compose("stop", "-t", "1", "bridge")
        self.compose("stop", "-t", "5", "telegram", "worker", "web", "api")
        left = [name for name, item in self.containers().items() if name in SERVICES and item["State"]["Running"]]
        if left:
            raise Failure("Не остановились: " + ", ".join(left))

    def start(self, names):
        self.compose("up", "-d", "--no-deps", "--no-build", *names)

    def install(self, record):
        source, target = self.releases / record["id"] / OVERRIDE, self.directory / OVERRIDE
        if source.exists():
            save(target, source.read_text())
        else:
            target.unlink(missing_ok=True)
            sync(self.directory)

    def switch(self, record):
        """Everything that can fail before the entrance opens: the images, api, web and the other containers."""
        self.install(record)
        self.start(INSIDE)
        self.compose("up", "--no-start", "--no-deps", "--no-build", *ENTRANCE)
        wrong = self.foreign(record, ENTRANCE)
        if wrong:
            raise Failure("; ".join(wrong))
        self.check(record, INSIDE, public=False)

    def finish(self, operation):
        """The entrance is open. From here the data belongs to the new release."""
        record = self.record(operation["to"])
        try:
            self.start(SERVICES)
            self.check(record)
        except Failure as error:
            raise Failure(f"{error}. Вход уже открыт, поэтому данные не возвращаю. "
                          "Прежние образы вернёт python3 tools/deploy.py rollback") from None
        record["result"] = "installed"
        if "closedAt" in operation:
            record["downtime"] = round(time.time() - operation["closedAt"])
            say(f"Простой {record['downtime']} с")
        self.write_record(record)
        self.set_state(current=record["id"], operation=None)
        say("Работает версия " + (record["revision"] or "")[:8])
        self.prune()

    def go_back(self):
        """Return to the release before the operation. Safe to repeat after any interruption."""
        operation = self.state()["operation"]
        target, before = self.record(operation["to"]), self.record(operation["from"])
        say("Возвращаю прежнюю версию")
        self.remove_helpers()
        if operation["phase"] != "returning":
            self.stop()
            if operation["phase"] == "migrating":
                self.return_database(self.releases / operation["to"] / "database.dump")
                say("База возвращена из копии")
            self.install(before)
            # Old processes may write from now on. A repeated return must not restore the copy again.
            self.phase("returning")
        self.start(SERVICES)
        try:
            self.check(before, seconds=WAIT_SECONDS if operation["healthy"] else 15)
        except Failure:
            if operation["healthy"]:
                raise
            say("Прежняя версия не проходила проверку и до выпуска")
        if operation["kind"] == "apply":
            self.write_record(dict(target, result="returned"))
        self.set_state(operation=None)
        say("Работает прежняя версия, данные не потеряны")
        self.prune()

    def close_and_switch(self, operation, change=None):
        """The only part with downtime. Any failure inside it goes back by itself."""
        try:
            self.set_state(current=operation["from"], operation=dict(operation, phase="closed", closedAt=time.time()))
            say("Вход закрыт")
            self.stop()
            if change:
                change()
            self.switch(self.record(operation["to"]))
        except BaseException as error:
            say(str(error) or type(error).__name__)
            try:
                self.go_back()
            except Failure as second:
                raise Failure(f"{second}. Возврат не завершён, повтори его: python3 tools/deploy.py rollback") from None
            raise Failure("Новая версия не установлена, работает прежняя") from None
        self.phase("open")
        say("Проверки внутри прошли, открываю вход")
        self.finish(self.state()["operation"])

    # Actions

    def current_record(self):
        """An installation made by hand is written down first, so there is something to return to."""
        current, services = self.record(self.state()["current"]), self.installed()
        if current and (current["digest"] or current["services"] == services):
            return current
        record = dict(id=self.stamp() + "-manual", revision=services["api"]["environment"], digest=None, image=None,
                      previous=None, services=services, result="installed", downtime=None)
        self.write_record(record)
        self.set_state(current=record["id"])
        return record

    @staticmethod
    def stamp():
        return datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    def healthy(self, record):
        try:
            self.check(record, seconds=15)
            return True
        except Failure as error:
            say(f"Текущая версия: {error}")
            return False

    def override(self, record, reference):
        lines = ["# Создан tools/deploy.py. Не меняй вручную: выпуск " + record["id"], "services:"]
        for name in SERVICES:
            settings = self.base[name].get("environment") or {}
            lines += [f"  {name}:", "    image: " + json.dumps(reference), "    pull_policy: never", "    environment:",
                      "      REVISION: " + json.dumps(record["revision"])]
            lines += [f"      {key}: !reset null" for key in REMOVED_SETTINGS if key in settings]
        return "\n".join(lines) + "\n"

    def check_config(self, path, record, reference):
        """The merged settings may differ from the private file only where a release is supposed to differ."""
        merged, base = self.config("compose.yaml", path)["services"], json.loads(json.dumps(self.base))
        for name in SERVICES:
            if not base[name].get("command"):
                raise Failure(f"В compose.yaml у {name} нет команды запуска, а образ один на всех")
            settings = {key: value for key, value in (base[name].get("environment") or {}).items() if key not in REMOVED_SETTINGS}
            base[name].update(image=reference, pull_policy="never", environment=dict(settings, REVISION=record["revision"]))
        if merged != base:
            raise Failure("Настройки выпуска меняют больше, чем образ и версию")

    def unpack(self, directory, reference):
        self.remove_helpers()
        helper = self.project + "-release-files"
        self.run("docker", "create", "--name", helper, reference, "true")
        try:
            self.run("docker", "cp", helper + ":/app/scenario-schema", str(directory / "migrations"))
            self.run("docker", "cp", helper + ":/app/migrate.sh", str(directory / "migrate.sh"))
        finally:
            self.remove_helpers()

    def rehearse(self, directory):
        """A broken migration shows itself here, while the old release still works."""
        name, copy = self.database[1] + "_rehearsal", directory / "rehearsal.dump"
        try:
            self.dump(copy)
            self.restore_as(name, copy)
            self.migrate(directory, name)
        finally:
            copy.unlink(missing_ok=True)
            self.drop(name)

    def apply(self, image, digest, revision, before):
        if self.state()["operation"]:
            raise Failure("Есть незавершённый выпуск")
        problems = self.problems()
        if problems:
            raise Failure("; ".join(problems))
        if self.versions(self.containers()) != before:
            raise Failure("Версии на сервере изменились после проверки, запусти команду снова")
        current, reference = self.current_record(), f"{image}@{digest}"
        if (current["digest"], current["revision"]) == (digest, revision):
            self.check(current)
            say("Эта версия уже установлена и работает")
            return
        healthy = self.healthy(current)
        name = self.stamp() + "-" + revision[:12]
        directory = self.releases / name
        record = dict(id=name, revision=revision, digest=digest, image=reference, previous=current["id"], services={},
                      result="unfinished", downtime=None)
        self.write_record(record)
        self.set_state(operation=dict(kind="apply", to=name, phase="prepare", healthy=healthy, **{"from": current["id"]}))
        try:
            self.own_image(reference)
            if not self.has_image(reference):
                say("Скачиваю образ")
                self.run("docker", "pull", "--quiet", reference, timeout=1800)
            self.check_image(reference, revision)
            image_id = self.text("docker", "image", "inspect", "--format", "{{.Id}}", reference)
            record["services"] = {service: dict(imageId=image_id, environment=revision) for service in SERVICES}
            self.write_record(record)
            save(directory / OVERRIDE, self.override(record, reference))
            self.check_config(directory / OVERRIDE, record, reference)
            self.unpack(directory, reference)
            shipped = {str(path.relative_to(directory / "migrations")) for path in (directory / "migrations").glob("*/migrations/*.sql")}
            foreign = set(self.psql("SELECT name FROM platform_migrations").splitlines()) - shipped
            if not shipped or foreign:
                raise Failure("В базе есть миграции, которых нет в образе: " + ", ".join(sorted(foreign)))
            say("Проверяю миграции на свежей копии базы")
            self.rehearse(directory)
        except BaseException as error:
            self.abandon()
            raise Failure(f"{str(error) or type(error).__name__}. Рабочая версия не останавливалась") from None

        def change():
            self.dump(directory / "database.dump")
            say("Копия базы сохранена")
            self.phase("migrating")
            self.migrate(directory, self.database[1])

        self.close_and_switch(self.state()["operation"], change)

    def abandon(self):
        """Nothing has been stopped yet."""
        operation = self.state()["operation"]
        self.remove_helpers()
        self.drop(self.database[1] + "_rehearsal")
        (self.releases / operation["to"] / "rehearsal.dump").unlink(missing_ok=True)
        self.write_record(dict(self.record(operation["to"]), result="refused"))
        self.set_state(operation=None)
        self.prune()

    def rollback(self):
        """Images only: data written since the release stays, so its migrations must suit the previous release."""
        state = self.state()
        operation = state["operation"]
        if operation and operation["phase"] != "open":
            raise Failure("Сначала разбери незавершённый выпуск")
        source = self.record(operation["to"] if operation else state["current"])
        target = self.record(operation["from"] if operation else source and source["previous"])
        if not target:
            raise Failure("Нет записи о прежнем выпуске")
        for service, wanted in target["services"].items():
            if not self.has_image(wanted["imageId"]):
                raise Failure(f"На сервере больше нет прежнего образа {service}")
        healthy = not operation and self.healthy(source)
        self.close_and_switch(dict(kind="rollback", to=target["id"], healthy=healthy, **{"from": source["id"]}))

    def resolve(self):
        operation = self.state()["operation"]
        if not operation:
            say("Незавершённых выпусков нет")
        elif operation["phase"] == "prepare":
            self.abandon()
            say("Прерванная подготовка убрана, рабочая версия не останавливалась")
        elif operation["phase"] == "open":
            self.finish(operation)
        else:
            self.go_back()

    def prune(self):
        """Forget old releases. Only records and images written down by this tool are removed."""
        state = self.state()
        current = self.record(state["current"])
        records = sorted(path.parent.name for path in self.releases.glob("*/record.json"))
        keep = {*records[-KEEP_RECORDS:], current["id"], current["previous"]}
        for name in set(records) - keep:
            shutil.rmtree(self.releases / name)
        for log in sorted(self.releases.glob("*.log"))[:-2 * KEEP_RECORDS]:
            log.unlink()
        path = self.releases / "images.json"
        owned = json.loads(path.read_text()) if path.exists() else []
        kept = [record for record in map(self.record, keep) if record]
        needed = {record["image"] for record in kept if record["result"] not in ("refused", "returned")}
        left = []
        for reference in owned:
            used = reference in needed or self.text("docker", "ps", "-aq", "--filter", "ancestor=" + reference)
            if used or (self.has_image(reference) and self.run("docker", "image", "rm", reference, check=False).returncode):
                left.append(reference)
        save(path, left)

    # Survival of the connection

    def locked(self):
        self.releases.mkdir(mode=0o700, exist_ok=True)
        self.lock = os.open(self.releases / "lock", os.O_RDWR | os.O_CREAT, 0o600)
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Failure("На сервере уже идёт выпуск") from None
        os.ftruncate(self.lock, 0)

    def detached(self, action, work):
        """The work belongs to its own session and writes to a file. ssh only shows that file."""
        self.locked()
        path = self.releases / f"{self.stamp()}-{action}-{os.getpid()}.log"
        log = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        child = os.fork()
        if child == 0:
            code = 1
            with contextlib.suppress(BaseException):
                os.setsid()
                os.write(self.lock, str(os.getpid()).encode())
                os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
                os.dup2(log, 1)
                os.dup2(log, 2)
                signal.signal(signal.SIGHUP, signal.SIG_IGN)
                signal.signal(signal.SIGINT, signal.SIG_IGN)
                signal.signal(signal.SIGTERM, interrupted)
                code = guarded(work)
            os._exit(code)
        os.close(self.lock)
        with path.open("rb") as reader:
            while True:
                done, status = os.waitpid(child, os.WNOHANG)
                while part := reader.read(65536):
                    os.write(1, part)
                if done:
                    return os.waitstatus_to_exitcode(status)
                time.sleep(0.2)


def interrupted(*_):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)  # The way back must not be interrupted by a second signal.
    raise Failure("Процесс остановлен")


def guarded(work):
    try:
        work()
        return 0
    except Failure as error:
        say("Отказ: " + str(error))
    except Exception:
        traceback.print_exc()
    return 1


def main(request):
    os.umask(0o077)
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    action, host = request.pop("action"), Host(request.pop("directory"), request.pop("origin"))
    if action == "facts":
        return guarded(lambda: print(json.dumps(host.facts(**request))))
    if action == "load":
        return guarded(lambda: (host.locked(), host.load(**request)))
    work = {"apply": host.apply, "rollback": host.rollback, "resolve": host.resolve}[action]
    return guarded(lambda: sys.exit(host.detached(action, lambda: work(**request))))


if __name__ == "__main__":
    sys.exit(main(json.loads(REQUEST)))  # noqa: F821 - tools/deploy.py puts the request here
