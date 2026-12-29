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
from urllib.error import HTTPError
from urllib.request import urlopen

INSIDE = ("api", "web")
ENTRANCE = ("worker", "telegram", "bridge")  # From here on somebody can write or receive a message.
SERVICES = INSIDE + ENTRANCE
REMOVED_SETTINGS = ("STAND_SERVER_PREVIEW",)
OVERRIDE = "compose.override.yaml"
KEEP_RECORDS = 5
FREE_BYTES = 3 * 2**30
RESERVE_BYTES = 8 * 2**20
WAIT_SECONDS = 60
LOCK_SECONDS = 15
COPY_SECONDS = 120
QUIET_SECONDS = 60
NEVER_STARTED = "0001-01-01T00:00:00Z"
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


class Choice(Failure):
    """Only the owner can decide which data is lost."""


def say(text):
    with contextlib.suppress(OSError):  # A full disk must not stop the way back.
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
        self.lock = self.memory = None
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

    def inspect(self, *filters):
        for _ in range(10):
            ids = self.text("docker", "ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + self.project,
                            *filters).split()
            if not ids:
                return []
            reply = self.run("docker", "inspect", *ids, check=False)
            if reply.returncode == 0:
                return json.loads(reply.stdout)
            time.sleep(0.3)  # A running release replaced a container between the two commands.
        raise Failure("Не удалось прочитать контейнеры")

    def containers(self):
        """Service name to `docker inspect`, without one-off containers."""
        return {item["Config"]["Labels"]["com.docker.compose.service"]: item
                for item in self.inspect("--filter", "label=com.docker.compose.oneoff=False")}

    def processes(self):
        """Every start changes StartedAt and every new container changes the ID, so equal values mean nothing ran."""
        items = [(item, item["Config"]["Labels"]["com.docker.compose.service"]) for item in self.inspect()]
        return {item["Id"]: [service, item["State"]["StartedAt"]] for item, service in items if service in SERVICES}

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
        if self.memory:
            return self.memory
        path = self.releases / "state.json"
        return json.loads(path.read_text()) if path.exists() else dict(current=None, operation=None)

    def set_state(self, **change):
        """The process that holds the lock also remembers what it wrote."""
        value = dict(self.state(), **change)
        save(self.releases / "state.json", value)
        self.memory = value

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
                elif self.image_id(wanted[name]["image"]) != item["Image"]:
                    found.append(f"Имя {wanted[name]['image']} указывает на другой образ, чем работает в {name}: вернуть его не получится. "
                                 "Верни имя командой docker tag или пересоздай контейнер")
            if not found:
                found += self.public_problems(self.installed()["api"]["environment"])
        if not found:
            found += self.space_problems(FREE_BYTES)
        return found

    def space_problems(self, spare):
        """Docker may keep its data on another disk. PostgreSQL sees both the disk of its volume and the disk of containers."""
        need = spare + 4 * int(self.psql(f"SELECT pg_database_size('{self.database[1]}')", database="postgres"))
        lines = self.compose("exec", "-T", "postgres", "df", "-Pk", "/", "/var/lib/postgresql").stdout.decode().splitlines()[1:]
        free = min(shutil.disk_usage(self.directory).free, *(int(line.split()[-3]) * 1024 for line in lines))
        return [f"Мало места на диске: свободно {free >> 20} МиБ, нужно {need >> 20} МиБ"] if free < need else []

    def public_problems(self, version):
        """The last check of a release goes through this address, so the server has to reach it beforehand."""
        try:
            with urlopen(self.origin + "/api/v1/stand", timeout=10) as reply:
                if json.load(reply)["revision"] == version:
                    return []
        except HTTPError:
            return []  # The proxy answers. A broken version may be the very reason for the release.
        except OSError as error:
            return ["Сервер не может открыть публичный адрес: " + type(error).__name__]
        except (ValueError, KeyError, TypeError):
            pass
        return ["Публичный адрес отвечает не этой установкой"]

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
        try:
            problems = [] if busy else self.problems()
        except Failure as error:
            problems = [str(error)]
        migrations = None  # Not read. An empty list would make every migration look new.
        if not busy:
            try:
                migrations = self.psql("SELECT name FROM platform_migrations").splitlines()
            except Failure:
                problems = problems or ["Не удалось прочитать базу"]
        containers = self.containers() if (self.directory / "compose.yaml").is_file() else {}
        versions = self.versions(containers)
        answers = {} if busy or "web" not in containers else self.answers(versions)
        previous = operation["from"] if operation and operation["phase"] == "open" else current and current["previous"]
        return dict(
            busy=busy, problems=problems,
            services={name: dict(revision=versions[name], **self.condition(containers[name]), answer=answers.get(name),
                                 working=self.queries(containers[name]) if name == "worker" and not busy else None) for name in versions},
            migrations=migrations,
            current=brief(current), previous=brief(self.record(previous)),
            operation=operation and dict(kind=operation["kind"], phase=operation["phase"],
                                         revision=self.record(operation["to"])["revision"],
                                         choice=None if busy else self.choice(operation)),
            downtime=current and current.get("downtime"), image=bool(digest) and self.has_image(f"{image}@{digest}"))

    @staticmethod
    def condition(container):
        """What Docker knows. A container without a health check has no health."""
        state = container["State"]
        return dict(running=state["Running"], restarting=state.get("Restarting", False), started=state["StartedAt"],
                    health=(state.get("Health") or {}).get("Status"))

    def answers(self, names):
        """Service name to the status of its own /health, or to the error. Empty when api cannot ask."""
        try:
            return self.ask({name: ("GET", self.health_address(name), None) for name in names}) or {}
        except Failure:
            return {}

    def queries(self, worker):
        """Does the worker still take its jobs? It asks PostgreSQL for them every two seconds. None means that it cannot be told."""
        networks = (worker.get("NetworkSettings") or {}).get("Networks") or {}
        addresses = [address for network in networks.values() for address in (network.get("IPAddress"), network.get("GlobalIPv6Address")) if address]
        if not addresses:
            return None
        listed = ",".join(f"'{address}'" for address in addresses)
        try:
            return self.psql(f"SELECT coalesce(max(query_start) > clock_timestamp() - interval '{QUIET_SECONDS} seconds', false) "
                             f"FROM pg_stat_activity WHERE client_addr IN ({listed})") == "t"
        except Failure:
            return None

    # Images

    def image_id(self, reference):
        return self.text("docker", "image", "inspect", "--format", "{{.Id}}", reference, check=False) or None

    def has_image(self, reference):
        return self.image_id(reference) is not None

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
        try:
            with partial.open("wb") as file:
                self.compose("exec", "-T", "postgres", "pg_dump", "-U", user, "-Fc", f"--lock-wait-timeout={LOCK_SECONDS}s", name, stdout=file)
                file.flush()
                os.fsync(file.fileno())
            with partial.open("rb") as file:
                self.compose("exec", "-T", "postgres", "pg_restore", "-l", stdin=file)
            partial.replace(path)
        finally:
            partial.unlink(missing_ok=True)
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
        for attempt in range(5):
            try:
                # One transaction: after a break there is either the old database or the returned one, and it accepts connections.
                self.psql(f"BEGIN; SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = '{name}'; "
                          f'ALTER DATABASE "{name}" RENAME TO "{broken}"; ALTER DATABASE "{copy}" RENAME TO "{name}"; COMMIT',
                          database="postgres")
                break
            except Failure:
                if attempt == 4:
                    raise
                time.sleep(1)  # Somebody connected between the two steps.
        self.drop(broken)

    def wait_for_copy(self):
        """The snapshot timer reads every table. A migration would wait for it with the entrance closed."""
        deadline, told = time.monotonic() + COPY_SECONDS, False
        while self.psql(f"SELECT count(*) FROM pg_stat_activity WHERE datname = '{self.database[1]}' AND application_name = 'pg_dump'") != "0":
            if not told:
                say("Жду, пока закончится резервное копирование")
                told = True
            if time.monotonic() > deadline:
                raise Failure("Резервное копирование не закончилось за две минуты, повтори позже")
            time.sleep(1)

    def remove_helpers(self):
        for helper in ("files", "migrate"):
            self.run("docker", "rm", "-fv", f"{self.project}-release-{helper}", check=False)

    def migrate(self, directory, database):
        """migrate.sh and the migrations come from the image itself. PostgreSQL trusts its own loopback."""
        postgres = self.containers()["postgres"]
        result = self.run("docker", "run", "--rm", "--name", self.project + "-release-migrate",
                          "--network", "container:" + postgres["Id"], "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=" + self.database[0],
                          "-e", "PGDATABASE=" + database, "-e", f"PGOPTIONS=-c lock_timeout={LOCK_SECONDS}s", "-v", f"{directory}/migrations:/source/apps/server/modules:ro",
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
        return [name + " создан из другого образа или с другой версией" for name in names
                if name not in actual or any(actual[name][key] != record["services"][name][key] for key in actual[name])]

    def health_address(self, name):
        return (self.scheme() if name in ("web", "bridge") else "http") + f"://{name}:8080/health"

    def ask(self, questions):
        """Name to answer for {name: (method, address, body)}. None means that api itself does not work."""
        reply = self.compose("exec", "-T", "api", "node", "-e", PROBE,
                             json.dumps([[name, *question] for name, question in questions.items()]), check=False, timeout=60)
        return None if reply.returncode else dict(json.loads(reply.stdout))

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
            # A process answers 503 when its version differs from api, as in an installation made by hand.
            matches = record["services"]["web" if name == "bridge" else name]["environment"] == record["services"]["api"]["environment"]
            questions[name] = (200 if matches else 503, "GET", self.health_address(name), None)
        answers = self.ask({name: question[1:] for name, question in questions.items()})
        if answers is None:
            return ["api не отвечает"]
        return [f"{name}: ответ {answer} вместо {questions[name][0]}" for name, answer in answers.items()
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

    def pin(self, record):
        """compose.yaml of a manual installation may name another image by now. Start exactly the ones that ran."""
        lines = [f"  {name}: {{image: {json.dumps(wanted['kept'])}, pull_policy: never}}" for name, wanted in record["services"].items()
                 if "kept" in wanted and self.image_id(self.base[name]["image"]) != wanted["imageId"]]
        path = self.releases / record["id"] / OVERRIDE
        if lines:
            say("В compose.yaml имена образов указывают на другие сборки, закрепляю прежние")
            save(path, "\n".join(["# Создан tools/deploy.py. Не меняй вручную: закреплены прежние образы", "services:", *lines]) + "\n")
        else:
            path.unlink(missing_ok=True)

    def install(self, record):
        if not record["digest"]:
            self.pin(record)
        source, target = self.releases / record["id"] / OVERRIDE, self.directory / OVERRIDE
        if source.exists():
            save(target, source.read_text())
        else:
            target.unlink(missing_ok=True)
            sync(self.directory)

    def switch(self, record):
        """Everything that can fail before the entrance opens: the images, api, web and the other containers."""
        operation = self.state()["operation"]
        with_data = operation["kind"] == "apply"
        if with_data and self.written(operation):
            raise Failure("Сервисы приложения запустил кто-то другой")
        self.install(record)
        try:
            self.compose("up", "--no-start", "--no-deps", "--no-build", *SERVICES)
        finally:
            if with_data:
                self.adopt(operation)
        self.start(INSIDE)
        wrong = self.foreign(record, ENTRANCE)
        if wrong:
            raise Failure("; ".join(wrong))
        self.check(record, INSIDE, public=False)

    def adopt(self, operation):
        """Remember the containers this release has just created, unless some of them have already run."""
        known, current = operation["processes"], self.processes()
        if all(value == known.get(name, [value[0], NEVER_STARTED]) for name, value in current.items()):
            operation = dict(operation, phase="switching", processes=current)
            self.memory = dict(self.state(), operation=operation)  # True even when the disk refuses to keep it.
            self.set_state(operation=operation)

    def written(self, operation):
        """Could anybody write after the copy was made? Any doubt counts as yes."""
        known, current = operation.get("processes"), self.processes()
        if operation["phase"] == "switching" and known:
            # The release starts api and web itself. Without the entrance and the worker nobody asks them to write.
            known, current = ({name: [service, None if service in INSIDE else started] for name, (service, started) in value.items()}
                              for value in (known, current))
        return not known or known != current

    @staticmethod
    def changed_data(operation):
        return operation["kind"] == "apply" and operation["phase"] in ("migrating", "switching")

    def choice(self, operation):
        if not self.changed_data(operation) or not self.written(operation):
            return None
        return (f"После копии базы ({operation['copiedAt']}) сервисы приложения запускались, в базе могут быть новые записи. "
                "Сама она из копии не вернётся. Выбери: python3 tools/deploy.py rollback --keep-data вернёт прежнюю версию с текущей базой, "
                "python3 tools/deploy.py rollback --restore-data вернёт базу из копии, а текущую сохранит в файл на сервере")

    def make_room(self):
        """Give the journal the space kept for it and drop what an interruption has left."""
        (self.releases / "reserve").unlink(missing_ok=True)
        for pattern in ("*/*.partial", "*/rehearsal.dump", "*.tmp", "*/*.tmp"):
            for path in self.releases.glob(pattern):
                path.unlink(missing_ok=True)

    def finish(self, operation):
        """The entrance is open. From here the data belongs to the new release."""
        record = self.record(operation["to"])
        try:
            self.start(SERVICES)
            self.check(record)
        except Failure as error:
            raise Failure(f"{error}. Вход уже открыт, поэтому данные не возвращаю. "
                          "Прежние образы вернёт python3 tools/deploy.py rollback") from None
        self.make_room()
        record["result"] = "installed"
        if "closedAt" in operation:
            record["downtime"] = round(time.time() - operation["closedAt"])
            say(f"Простой {record['downtime']} с")
        self.write_record(record)
        self.set_state(current=record["id"], operation=None)
        say("Работает версия " + (record["revision"] or "")[:8])
        self.prune()

    def go_back(self, data=None):
        """Return to the release before the operation. Safe to repeat after any interruption."""
        operation = self.state()["operation"]
        target, before = self.record(operation["to"]), self.record(operation["from"])
        choice = self.choice(operation)
        if choice and not data:
            raise Choice(choice)  # The site may be working right now: nothing has been stopped.
        say("Возвращаю прежнюю версию")
        self.remove_helpers()
        self.make_room()
        unsaved = False
        if operation["phase"] != "returning":
            if self.changed_data(operation) and data != "keep":
                if data == "restore" and (problems := self.space_problems(0)):
                    raise Failure("; ".join(problems))
                self.stop()
                if data == "restore":
                    path = self.releases / operation["to"] / f"before-restore-{self.stamp()}.dump"
                    self.dump(path)
                    say(f"Текущая база сохранена на сервере: {path}")
                self.return_database(self.releases / operation["to"] / "database.dump")
                say(f"База возвращена из копии ({operation['copiedAt']})")
            self.install(before)
            # Old processes may write from now on. A repeated return must not restore the copy again.
            # Without this line the changed containers still prove that they ran.
            try:
                self.phase("returning")
            except OSError:
                unsaved = True
        self.start(SERVICES)
        try:
            self.check(before, seconds=WAIT_SECONDS if operation["healthy"] else 15)
        except Failure:
            if operation["healthy"]:
                raise
            say("Прежняя версия не проходила проверку и до выпуска")
        if unsaved:
            raise Failure("Прежняя версия работает, но журнал не записан: на диске нет места. Освободи место и запусти "
                          "python3 tools/deploy.py rollback" + (" --keep-data" if self.changed_data(operation) else ""))
        if operation["kind"] == "apply":
            self.write_record(dict(target, result="returned"))
        self.set_state(operation=None)
        say("Работает прежняя версия" + ("" if data == "restore" else ", данные не потеряны"))
        self.prune()

    def close_and_switch(self, operation, change=None):
        """The only part with downtime. Any failure inside it goes back by itself."""
        try:
            save(self.releases / "reserve", "0" * RESERVE_BYTES)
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
            except Choice:
                raise
            except Exception as second:
                raise Failure(f"{second}. Возврат не завершён, повтори его: python3 tools/deploy.py rollback") from None
            raise Failure("Новая версия не установлена, работает прежняя") from None
        self.phase("open")
        say("Проверки внутри прошли, открываю вход")
        self.finish(self.state()["operation"])

    # Actions

    def current_record(self):
        """An installation made by hand is written down first, so there is something to return to."""
        current, services = self.record(self.state()["current"]), self.installed()
        if current and (current["digest"] or not self.foreign(current, SERVICES)):
            return current
        record = dict(id=self.stamp() + "-manual", revision=services["api"]["environment"], digest=None, image=None,
                      previous=None, services=services, result="installed", downtime=None)
        # Docker forgets an image without a name as soon as its last container is replaced.
        for name, wanted in services.items():
            wanted["kept"] = f"{self.project}-return:{record['id']}-{name}"
            self.own_image(wanted["kept"])
            self.run("docker", "image", "tag", wanted["imageId"], wanted["kept"])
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
            image_id = self.image_id(reference)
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
            problems = self.space_problems(2**30)  # The image has already taken its share.
            if problems:
                raise Failure("; ".join(problems))
            self.wait_for_copy()
        except BaseException as error:
            self.abandon()
            raise Failure(f"{str(error) or type(error).__name__}. Рабочая версия не останавливалась") from None

        def change():
            operation = dict(self.state()["operation"], processes=self.processes(),
                             copiedAt=datetime.datetime.now().strftime("%d.%m %H:%M"))
            self.dump(directory / "database.dump")
            if self.written(operation):
                raise Failure("Сервисы приложения запустил кто-то другой")
            say("Копия базы сохранена")
            self.set_state(operation=dict(operation, phase="migrating"))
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

    def resolve(self, data=None):
        operation = self.state()["operation"]
        if data and not (operation and self.changed_data(operation)):
            raise Failure("Выбор о базе не нужен: она не менялась или уже возвращена. Запусти rollback без флага")
        if not operation:
            say("Незавершённых выпусков нет")
        elif operation["phase"] == "prepare":
            self.abandon()
            say("Прерванная подготовка убрана, рабочая версия не останавливалась")
        elif operation["phase"] == "open":
            self.finish(operation)
        else:
            self.go_back(data)

    def prune(self):
        """Forget old releases. Only records and images written down by this tool are removed."""
        state = self.state()
        current = self.record(state["current"])
        records = sorted(path.parent.name for path in self.releases.glob("*/record.json"))
        keep = {*records[-KEEP_RECORDS:], current["id"], current["previous"]}
        for name in set(records) - keep:
            # Writes taken away from the site by --restore-data exist only there.
            if not list((self.releases / name).glob("before-restore-*.dump")):
                shutil.rmtree(self.releases / name)
        for log in sorted(self.releases.glob("*.log"))[:-2 * KEEP_RECORDS]:
            log.unlink()
        path = self.releases / "images.json"
        owned = json.loads(path.read_text()) if path.exists() else []
        kept = [record for record in map(self.record, keep) if record]
        needed = {record["image"] for record in kept if record["result"] not in ("refused", "returned")}
        needed |= {wanted.get("kept") for record in kept for wanted in record["services"].values()}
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
    except OSError as error:
        say("Отказ: " + (error.strerror or type(error).__name__) + ". Итог покажет python3 tools/deploy.py status")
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
