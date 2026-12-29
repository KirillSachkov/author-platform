"""Rehearse production deployment on a disposable Compose project shaped like the real one.

Seven services, application containers from differing hand-made images, one private compose.yaml with
inline settings. The registry and the database are real. Only GitHub and the ssh transport are replaced:
ssh runs the same command on this computer.
"""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from deploy_fixture import FAKE_GH, FAULTY_DOCKER, REGISTRY, install

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import docker_retry  # noqa: E402
from tools.release import configure_tls  # noqa: E402
from tools.release_bundle import export_bundle  # noqa: E402

IDENTITY = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test"]
SERVICES = ["api", "web", "worker", "telegram", "bridge"]
FAKE_SSH = """#!{python}
import os, sys
os.execvp("sh", ["sh", "-c", sys.argv[-1]])
"""
MARKER = "synthetic-retained"
MATERIAL = "/var/lib/material-objects/synthetic-material"
UPDATE = "UPDATE stand.samples SET title = title || ' updated' WHERE title IS NOT NULL;\n"
# Slow only in the working database after Rehearsal.slow(): neither its rehearsal copy nor the returned copy has the setting.
PAUSE = "SELECT pg_sleep(coalesce(current_setting('rehearsal.pause', true), '0')::int);\n"
# The waits of tools/deploy_server.py for the copy that this test releases. The server has no way to set them:
# tests/deploy-contract.py holds its values.
SHORTER = {"WAIT_SECONDS = 60": "WAIT_SECONDS = 20", "LOCK_SECONDS = 15": "LOCK_SECONDS = 3"}


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class Rehearsal:
    def __init__(self, directory):
        self.home = directory
        self.project = "ap-deploy-" + secrets.token_hex(6)
        self.checkout, self.server, self.world = directory / "checkout", directory / "server", directory / "world"
        self.port, self.images = free_port(), []
        self.server.mkdir(mode=0o700)
        (self.world / "artifacts").mkdir(parents=True)
        self.env = dict(os.environ, HOME=str(directory), WORLD=str(self.world), SSL_CERT_FILE=str(self.server / "tls/cert.pem"),
                        DOCKER_CONFIG=os.environ.get("DOCKER_CONFIG", str(Path.home() / ".docker")),
                        REAL_DOCKER=shutil.which("docker"),
                        PATH=install(directory / "bin", ssh=FAKE_SSH, gh=FAKE_GH, docker=FAULTY_DOCKER))
        self.env.pop("AUTHOR_DEPLOY_CONFIG_FILE", None)
        self.runs, self.attested = [], {}

    # Commands

    def run(self, *command, cwd=None, check=True, fetch=False):
        """`fetch` marks a build or a pull: it alone may repeat after a named failure of the infrastructure."""
        result = (docker_retry.run if fetch else subprocess.run)(command, cwd=cwd or self.server, env=self.env, capture_output=True, text=True)
        assert not check or result.returncode == 0, (command, result.stdout[-1000:], result.stderr[-3000:])
        return result

    def git(self, *args):
        return self.run("git", *IDENTITY, *args, cwd=self.checkout).stdout.strip()

    def commit(self, message, sql=None):
        if sql:
            name = f"9{len(self.runs):02}-rehearsal.sql"
            (self.checkout / "apps/server/modules/stand/migrations" / name).write_text(sql)
        self.git("add", ".")
        self.git("commit", "-qm", message, "--allow-empty")
        self.git("push", "-q", "origin", "HEAD:refs/heads/main")
        return self.git("rev-parse", "HEAD")

    def build(self, tag, text):
        context = self.home / "context"
        shutil.rmtree(context, ignore_errors=True)
        shutil.copytree(self.checkout / "apps/server/modules/stand/migrations", context / "migrations")
        (context / "Dockerfile").write_text(text)
        self.run("docker", "build", "-q", "-t", tag, str(context), fetch=True)
        self.images.append(tag)

    def psql(self, sql, database="platform"):
        return self.run("docker", "compose", "exec", "-T", "postgres", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform",
                        "-d", database, "-c", sql).stdout.strip()

    def slow(self, seconds):
        self.psql(f"ALTER DATABASE platform SET rehearsal.pause = {seconds}")

    # The installation

    def prepare(self):
        self.run("git", "clone", "--quiet", "--no-local", str(ROOT), str(self.checkout), cwd=self.home)
        self.git("checkout", "-q", "--detach", subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip())
        self.run("git", "init", "-q", "--bare", str(self.home / "origin.git"), cwd=self.home)
        # A shallow CI checkout has no parents to push.
        self.run("git", "config", "receive.shallowUpdate", "true", cwd=self.home / "origin.git")
        self.git("remote", "set-url", "origin", str(self.home / "origin.git"))
        script = self.checkout / "tools/deploy_server.py"
        text = script.read_text()
        for line, shorter in SHORTER.items():
            assert text.count(f"\n{line}\n") == 1, line
            text = text.replace(f"\n{line}\n", f"\n{shorter}\n")
        script.write_text(text)
        self.oldest = self.commit("Synthetic older version")
        self.old = self.commit("Synthetic current version")
        self.base = self.project + "-base"
        self.run("docker", "build", "-q", "--target", "application", "-t", self.base, str(self.checkout), fetch=True)
        self.images.append(self.base)
        for name in ("site", "bot"):
            self.build(f"{self.project}-{name}:hand", f"FROM {self.base}\nLABEL hand={name}\n")
        # A public port exists only for this test registry and for the bridge.
        self.registry_port = free_port()
        self.run("docker", "run", "-d", "--name", self.project + "-registry", "-p", f"127.0.0.1:{self.registry_port}:5000", REGISTRY, fetch=True)
        self.image = f"127.0.0.1:{self.registry_port}/author-platform"
        settings = self.home / ".config/author-platform/deploy.json"
        settings.parent.mkdir(parents=True)
        settings.write_text(json.dumps(dict(ssh="rehearsal", directory=str(self.server), image=self.image,
                                            origin=f"https://127.0.0.1:{self.port}")))
        settings.chmod(0o600)
        self.write_compose()
        self.compose_text = (self.server / "compose.yaml").read_bytes()
        # The services never pull, so a clean computer has to receive these images first.
        for image in (self.postgres, self.mailpit):
            if self.run("docker", "image", "inspect", image, check=False).returncode:
                self.run("docker", "pull", "-q", image, fetch=True)
        self.run("docker", "compose", "up", "-d", "--wait", "postgres", "mailpit")
        modules = self.checkout / "apps/server/modules"
        self.run("docker", "run", "--rm", "--network", f"container:{self.project}-postgres-1", "-e", "PGHOST=127.0.0.1", "-e", "PGUSER=platform",
                 "-e", "PGDATABASE=platform", "-e", "APP_PASSWORD=" + self.password, "-v", f"{modules}:/source/apps/server/modules:ro",
                 "-v", f"{self.checkout}/tools/migrate.sh:/migrate.sh:ro", "--entrypoint", "/bin/sh", self.postgres, "/migrate.sh")
        self.psql(f"UPDATE stand.samples SET title = '{MARKER}'")
        self.run("docker", "compose", "up", "-d", "--wait")
        # The application itself writes the material, with its own user and rights.
        self.run("docker", "compose", "exec", "-T", "api", "node", "-e", f"require('fs').writeFileSync('{MATERIAL}', '{MARKER}', {{ mode: 0o600 }})")

    def write_compose(self):
        stand = (ROOT / "compose.yaml").read_text()
        self.postgres = re.search(r"postgres:\S+@sha256:\w+", stand)[0]
        self.mailpit = re.search(r"ghcr\.io/axllent/mailpit:\S+", stand)[0]
        with (self.home / "tls.lock").open("w") as lock:
            configure_tls(self.server / "tls", lock)
        for name in ("objects", "scenarios", "evidence", "recordings"):
            (self.server / name).mkdir()
            (self.server / name).chmod(0o777)
        secret, password = secrets.token_hex(32), secrets.token_hex(16)
        common = {"restart": "unless-stopped", "pull_policy": "never", "security_opt": ["no-new-privileges:true"],
                  "logging": {"driver": "local"}, "networks": ["isolated"]}
        process = dict(common, cap_drop=["ALL"], user="node")
        site, bot = self.project + "-site:hand", self.project + "-bot:hand"
        database = dict(PGHOST="postgres", PGUSER="platform_app", PGDATABASE="platform", PGPASSWORD=password)
        self.password = password
        internal = dict(API_URL="http://api:8080", TELEGRAM_INTERNAL_SECRET=secret)

        def bind(source, target, read_only=True):
            return dict(type="bind", source=str(self.server / source), target=target, read_only=read_only)

        services = {
            "postgres": dict(common, image=self.postgres, volumes=["db:/var/lib/postgresql"],
                             environment=dict(POSTGRES_USER="platform", POSTGRES_DB="platform", POSTGRES_PASSWORD=password),
                             healthcheck=dict(test=["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "platform"], interval="2s", retries=20, start_period="30s", start_interval="500ms")),
            "mailpit": dict(common, image=self.mailpit),
            "api": dict(process, image=site, command=["node", "dist/apps/server/api.js"], networks=["isolated", "providers"],
                        volumes=[bind("objects", "/var/lib/material-objects", False), bind("scenarios", "/var/lib/scenarios", False)],
                        environment=dict(internal, **database, REVISION=self.old, BETTER_AUTH_SECRET=secret, STAND_PROJECT=self.project,
                                         STAND_ROLE_KEY="", STAND_SERVER_PREVIEW="1", PLATFORM_VERIFICATION="local", PLATFORM_SCENARIOS="disabled"),
                        healthcheck=dict(test=["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"],
                                         interval="3s", timeout="5s", retries=10, start_period="30s", start_interval="500ms")),
            "web": dict(process, image=site, command=["node", "dist/apps/web/web.js"], user=f"{os.getuid()}:{os.getgid()}",
                        volumes=[bind("tls", "/stand-tls"), bind("evidence", "/feature-check-evidence"), bind("recordings", "/recordings")],
                        environment=dict(API_URL="http://api:8080", REVISION=self.old, STAND_TLS="1", STAND_ROLE_KEY="", STAND_SERVER_PREVIEW="1",
                                         PLATFORM_VERIFICATION="local", PLATFORM_VERIFICATION_EVIDENCE="/feature-check-evidence",
                                         NODE_EXTRA_CA_CERTS="/stand-tls/cert.pem")),
            "worker": dict(process, image=bot, command=["node", "dist/apps/server/worker.js"], networks=["isolated", "providers"],
                           environment=dict(internal, **database, REVISION=self.oldest)),
            "telegram": dict(process, image=bot, command=["node", "dist/apps/telegram/bot.js"], networks=["isolated", "telegram"],
                             environment=dict(internal, REVISION=self.oldest)),
            "bridge": dict(process, image=bot, command=["node", "dist/apps/web/release-ingress.js"], networks=["isolated", "edge"],
                           ports=[f"127.0.0.1:{self.port}:8080"]),
        }
        networks = {"isolated": {"internal": True}, "edge": {}, "providers": {}, "telegram": {}}
        path = self.server / "compose.yaml"
        path.write_text(json.dumps(dict(name=self.project, services=services, networks=networks, volumes={"db": {}})))
        path.chmod(0o600)

    def publish(self, message, sql, layer="", private=False):
        """Do what Harness does on main: one image of this commit in the registry, with an attestation."""
        sha = self.commit(message, sql)
        local = f"{self.project}-new{len(self.runs)}"
        self.build(local, f"FROM {self.base}\nCOPY migrations /app/scenario-schema/stand/migrations\n{layer}\nLABEL org.opencontainers.image.revision={sha}\n")
        number = len(self.runs) + 1
        self.runs.append(dict(databaseId=number, headSha=sha, status="completed", conclusion="success"))
        if private:
            references = json.loads(self.run("docker", "image", "inspect", "--format", "{{json .RepoDigests}}", local).stdout)
            application = next(item for item in references if item.startswith(local + "@"))
            images = dict.fromkeys(["api", "web", "worker", "telegram", "ingress"], application)
            images.update(dict.fromkeys(["postgres", "migrate", "mailpit"], self.postgres))
            with (self.home / "tls.lock").open("w") as lock:
                full = self.home / "history"
                self.run("git", "init", "-q", str(full), cwd=self.home)
                self.run("git", *IDENTITY, "commit", "-qm", "synthetic", "--allow-empty", cwd=full)
                export_bundle(self.world / "artifacts" / ("bundle-" + sha), dict(revision=sha, images=images), full, lock)
            raw = subprocess.check_output(["tar", "-xOf", str(self.world / "artifacts" / ("bundle-" + sha) / "images.tar"),
                                           "blobs/sha256/" + application.split("@sha256:")[1]])
            receipt = self.world / "artifacts" / ("image-" + sha)
            receipt.mkdir()
            (receipt / "manifest.json").write_bytes(raw)
        else:
            self.run("docker", "tag", local, f"{self.image}:{sha}")
            self.run("docker", "push", "-q", f"{self.image}:{sha}")
            self.run("docker", "image", "rm", f"{self.image}:{sha}")
            raw = self.run("docker", "buildx", "imagetools", "inspect", "--raw", f"{self.image}:{sha}").stdout.encode()
        # The host has to receive the image, not to find it here.
        self.run("docker", "image", "rm", local)
        self.images.remove(local)
        self.attested[hashlib.sha256(raw).hexdigest()] = sha
        (self.world / "runs.json").write_text(json.dumps(self.runs))
        (self.world / "attested.json").write_text(json.dumps(self.attested))
        return sha

    # Observation

    def deploy(self, *args, ok=True):
        started = time.monotonic()
        result = self.run(sys.executable, "tools/deploy.py", *args, cwd=self.checkout, check=False)
        text = result.stdout + result.stderr
        assert (result.returncode == 0) is ok, text[-4000:]
        assert "Traceback" not in text, text[-4000:]
        print(f"  {' '.join(args)[:24]}: {time.monotonic() - started:.0f} с", flush=True)
        return text

    def signs(self, revision):
        """What the check after a release (tools/checks/live.py) learns about the services: the faults and the work of the worker."""
        code = ("import json, sys; from tools import deploy; from tools.checks.live import service_problems; "
                "services = deploy.host_facts(deploy.read_settings())['services']; "
                "print(json.dumps([service_problems(services, sys.argv[1]), services['worker']['working']]))")
        return json.loads(self.run(sys.executable, "-c", code, revision, cwd=self.checkout).stdout)

    def containers(self):
        ids = self.run("docker", "ps", "-q", "--filter", "label=com.docker.compose.project=" + self.project).stdout.split()
        items = json.loads(self.run("docker", "inspect", *ids).stdout)
        return {item["Config"]["Labels"]["com.docker.compose.service"]: item for item in items}

    def processes(self):
        return {name: (item["Id"], item["State"]["StartedAt"]) for name, item in self.containers().items()}

    def verify(self, revision, title, migrations, pinned=False):
        """What a visitor, the timers and the owner see. `revision` is None for the installation made by hand."""
        # The timers count containers with a plain `docker compose` in this directory.
        assert len(self.run("docker", "compose", "ps", "--status", "running", "-q").stdout.split()) == 7
        with urlopen(f"https://127.0.0.1:{self.port}/api/v1/stand", timeout=10,
                     context=ssl.create_default_context(cafile=str(self.server / "tls/cert.pem"))) as reply:
            assert json.load(reply) == dict(version=1, revision=revision or self.old, sample=title)
        material = self.run("docker", "compose", "exec", "-T", "api", "node", "-e", f"process.stdout.write(require('fs').readFileSync('{MATERIAL}'))")
        assert material.stdout == MARKER, "Файл материала изменился"
        containers = self.containers()
        for name in SERVICES:
            environment = dict(line.split("=", 1) for line in containers[name]["Config"]["Env"])
            assert environment.get("REVISION") == (revision or {"api": self.old, "web": self.old, "bridge": None}.get(name, self.oldest)), name
            assert ("STAND_SERVER_PREVIEW" in environment) is (revision is None and name in ("api", "web")), name
        images = {containers[name]["Image"] for name in SERVICES}
        assert len(images) == (1 if revision else 2)
        applied = self.psql("SELECT count(*) FROM platform_migrations WHERE name LIKE 'stand/migrations/9%'")
        assert int(applied) == migrations, applied
        assert self.psql("SELECT count(*) FROM pg_database WHERE datname LIKE 'platform_%'") == "0"
        assert (self.server / "compose.yaml").read_bytes() == self.compose_text
        assert (self.server / "compose.override.yaml").exists() is (pinned or revision is not None)
        releases = self.server / "releases"
        for path in [releases, *releases.rglob("*")]:
            if path.parent.name not in ("migrations",) and "migrations" not in path.relative_to(releases).parts and path.name != "migrate.sh":
                assert path.stat().st_mode & 0o077 == 0, path
        assert not self.run("docker", "ps", "-aq", "--filter", f"name={self.project}-release-").stdout

    def clean(self):
        # After a failed check the detached host script may still be working.
        lock = self.server / "releases/lock"
        if lock.exists():
            with lock.open() as file:
                try:
                    fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    os.kill(int(file.read()), signal.SIGKILL)
                    fcntl.flock(file, fcntl.LOCK_EX)
        self.run("docker", "compose", "-f", "compose.yaml", "down", "--volumes", "--timeout", "0", check=False)
        for name in ("registry", "release-files", "release-migrate"):
            self.run("docker", "rm", "-fv", f"{self.project}-{name}", check=False)
        owned = self.server / "releases/images.json"
        for reference in [*(json.loads(owned.read_text()) if owned.exists() else []), *reversed(self.images)]:
            self.run("docker", "image", "rm", reference, check=False)


def scenario_release(case):
    """Install, repeat, roll back to the installation made by hand."""
    first = case.publish("Synthetic first release", UPDATE)
    before = case.processes()
    plan = case.deploy("plan")
    assert "stand/migrations/900-rehearsal.sql" in plan and "Synthetic first release" in plan, plan
    assert case.processes() == before and not (case.server / "releases").exists(), "plan не должен менять сервер"
    text = case.deploy("apply", first)
    print("  " + re.search(r"Простой \d+ с", text)[0])
    case.verify(first, MARKER + " updated", 1)
    assert {name: value for name, value in case.processes().items() if name in ("postgres", "mailpit")} == {
        name: value for name, value in before.items() if name in ("postgres", "mailpit")}
    installed = case.processes()
    signs = case.signs(first)
    assert signs == [{}, True], signs
    assert "Выпускать нечего" in case.deploy("apply") and case.processes() == installed
    case.psql("UPDATE stand.samples SET title = 'written-later'")
    case.deploy("rollback")
    # The data stays. Images made by hand were never ours to remove.
    case.verify(None, "written-later", 1)
    assert "Нет записи" in case.deploy("rollback", ok=False)
    case.verify(None, "written-later", 1)
    # Somebody replaces a container by hand once more: the way back must lead to that installation.
    case.build(case.project + "-later:hand", f"FROM {case.base}\nLABEL hand=later\n")
    case.compose_text = case.compose_text.replace(b"-bot:hand", b"-later:hand")
    (case.server / "compose.yaml").write_bytes(case.compose_text)
    case.run("docker", "compose", "up", "-d", "--wait")
    by_hand = {name: item["Image"] for name, item in case.containers().items()}
    second = case.publish("Synthetic second release", UPDATE)
    case.deploy("apply")
    case.verify(second, "written-later updated", 2)
    case.deploy("rollback")
    case.verify(None, "written-later updated", 2)
    assert {name: item["Image"] for name, item in case.containers().items()} == by_hand


def scenario_private(case):
    """The package is closed for reading: the image goes through ssh. Then an ordinary release and one step back."""
    first = case.publish("Synthetic private release", UPDATE, private=True)
    assert "через ssh" in case.deploy("apply", first)
    case.verify(first, MARKER + " updated", 1)
    second = case.publish("Synthetic second release", UPDATE)
    case.deploy("apply", second)
    case.verify(second, MARKER + " updated updated", 2)
    assert "Прежний выпуск: " + first[:8] in case.deploy("status")
    case.deploy("rollback")
    case.verify(first, MARKER + " updated updated", 2)


def scenario_failure(case):
    """A broken migration costs no downtime. A broken process returns the images and the data."""
    before = case.processes()
    case.publish("Synthetic broken migration", UPDATE + "SELECT 1 / 0;\n")
    text = case.deploy("apply", ok=False)
    assert "22012" in text and "не останавливалась" in text and "Вход закрыт" not in text, text
    assert case.processes() == before
    case.verify(None, MARKER, 0)
    # The next commit repairs the migration but its web never becomes healthy.
    (case.checkout / "apps/server/modules/stand/migrations/900-rehearsal.sql").write_text(UPDATE)
    broken = "RUN printf 'setInterval(()=>{},1000)' > /app/dist/apps/web/web.js"
    case.publish("Synthetic broken web", UPDATE, "USER root\n" + broken + "\nUSER node")
    text = case.deploy("apply", ok=False)
    assert "Копия базы сохранена" in text and "База возвращена" in text and "работает прежняя" in text, text
    case.verify(None, MARKER, 0)
    assert "Незавершённый выпуск: нет" in case.deploy("status")
    # Images of refused releases are gone, those made by hand stay.
    assert not [name for name in json.loads((case.server / "releases/images.json").read_text()) if name.startswith(case.image)]


def scenario_late(case):
    """The bot breaks after the entrance has opened: the data stays, the owner decides about the images."""
    broken = "RUN echo 'process.exit(1)' > /app/dist/apps/telegram/bot.js"
    sha = case.publish("Synthetic broken bot", UPDATE, "USER root\n" + broken + "\nUSER node")
    text = case.deploy("apply", ok=False)
    assert "Вход уже открыт" in text and "deploy.py rollback" in text and "База возвращена" not in text, text
    assert "Незавершённый выпуск: " + sha[:8] in case.deploy("status")
    case.psql("UPDATE stand.samples SET title = 'written-later'")
    # The repeated call tries to finish the same release and still tells the truth.
    assert "Вход уже открыт" in case.deploy("apply", ok=False)
    case.deploy("rollback")
    case.verify(None, "written-later", 1)
    repaired = case.publish("Synthetic repaired bot", UPDATE)
    case.deploy("apply")
    case.verify(repaired, "written-later updated", 2)


def scenario_interruption(case):
    """Lose ssh, then kill the host script itself."""
    first = case.publish("Synthetic slow release", UPDATE + PAUSE)
    case.slow(5)
    with watching(case, "Вход закрыт") as process:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
        assert "уже идёт выпуск" in case.deploy("apply", ok=False)
        assert "уже идёт выпуск" in case.deploy("rollback", ok=False)
    wait_idle(case)
    case.verify(first, MARKER + " updated", 1)
    # The way back has to begin while this migration still works.
    second = case.publish("Synthetic killed release", UPDATE + PAUSE)
    case.slow(15)
    volume = kill_while_migrating(case)
    assert set(case.containers()) & set(SERVICES) == set(), "Вход должен быть закрыт"
    wait_idle(case)
    assert "Незавершённый выпуск: " + second[:8] in case.deploy("status")
    assert "незавершённый" in case.deploy("plan", ok=False)
    text = case.deploy("apply")
    assert "База возвращена" in text and "Работает версия " + second[:8] in text, text
    assert case.run("docker", "volume", "inspect", volume, check=False).returncode, "Остался том прерванной миграции"
    case.verify(second, MARKER + " updated updated", 2)


def interrupted(case, message):
    """The host script dies while the database is being changed. The entrance stays closed."""
    sha = case.publish(message, UPDATE + PAUSE)
    case.slow(4)
    kill_while_migrating(case)
    wait_idle(case)
    return sha


def scenario_reopened(case):
    """Somebody opened the closed site by hand and people wrote: the copy must not erase that by itself."""
    interrupted(case, "Synthetic killed release")
    assert "Внимание" not in case.deploy("status")
    case.run("docker", "compose", "up", "-d", "--wait")
    case.psql("UPDATE stand.samples SET title = 'written-by-learner'")
    working = case.processes()
    for command in ("status", "plan", "apply", "rollback"):
        text = case.deploy(command, ok=command == "status")
        assert "--keep-data" in text and "--restore-data" in text, text
        assert case.processes() == working, "Работающий сайт нельзя останавливать до выбора"
    assert case.psql("SELECT title FROM stand.samples") == "written-by-learner"
    case.deploy("rollback", "--keep-data")
    # The learner's write waited for the interrupted migration, so that one is complete.
    case.verify(None, "written-by-learner", 1)
    assert "Незавершённый выпуск: нет" in case.deploy("status")
    before = case.psql("SELECT count(*) FROM platform_migrations")
    interrupted(case, "Synthetic second killed release")
    # Traces of a run that has already ended: the containers are stopped, then recreated without a start.
    case.run("docker", "compose", "start", "api", "worker")
    case.psql("UPDATE stand.samples SET title = 'written-and-stopped'")
    case.run("docker", "compose", "stop", "-t", "1", "api", "worker")
    assert "--restore-data" in case.deploy("rollback", ok=False)
    case.run("docker", "compose", "up", "--no-start", "--force-recreate", *SERVICES)
    assert "--restore-data" in case.deploy("rollback", ok=False)
    assert case.psql("SELECT title FROM stand.samples") == "written-and-stopped"
    case.deploy("rollback", "--restore-data")
    case.verify(None, "written-by-learner", 1)
    assert case.psql("SELECT count(*) FROM platform_migrations") == before
    kept, = (case.server / "releases").glob("*/before-restore-*.dump")
    with kept.open("rb") as file:
        assert b"written-and-stopped" in subprocess.check_output(
            ["docker", "compose", "exec", "-T", "postgres", "pg_restore", "-a", "-n", "stand", "-t", "samples", "-f", "-"],
            cwd=case.server, env=case.env, stdin=file)


def scenario_retagged(case):
    """A tag may point to another image than the one that runs. The way back starts exactly what ran."""
    first = case.publish("Synthetic first release", UPDATE)
    before, tag = case.processes(), case.project + "-bot:hand"
    running = case.containers()["worker"]["Image"]
    case.run("docker", "tag", tag, case.project + "-original:hand")
    case.images.append(case.project + "-original:hand")
    case.build(tag, f"FROM {case.base}\nLABEL hand=rebuilt\n")
    for command in ("plan", "apply"):
        text = case.deploy(command, ok=False)
        assert all(name in text for name in ("worker", "telegram", "bridge")) and "другой образ" in text, text
    assert case.processes() == before
    case.run("docker", "tag", case.project + "-original:hand", tag)
    # An address the server cannot open would show itself only after the entrance has opened.
    settings = case.home / ".config/author-platform/deploy.json"
    working = settings.read_text()
    settings.write_text(json.dumps(dict(json.loads(working), origin=f"https://127.0.0.1:{free_port()}")))
    assert "убличный адрес" in case.deploy("plan", ok=False)
    settings.write_text(working)
    case.deploy("apply", first)
    # Now the old containers are gone, and the only other name of their image goes too.
    case.build(tag, f"FROM {case.base}\nLABEL hand=rebuilt-later\n")
    case.run("docker", "image", "rm", case.project + "-original:hand")
    case.deploy("rollback")
    assert {case.containers()[name]["Image"] for name in ("worker", "telegram", "bridge")} == {running}
    case.verify(None, MARKER + " updated", 1, pinned=True)
    second = case.publish("Synthetic second release", UPDATE)
    case.deploy("apply")
    case.verify(second, MARKER + " updated updated", 2)


def scenario_stuck(case):
    """Trouble with the disk, with locks and with power while the entrance is closed."""
    fault = case.world / "fault"
    case.publish("Synthetic release without space", UPDATE)
    fault.write_text("rehearsal passes")
    text = case.deploy("apply", ok=False)
    assert "No space left" in text and "работает прежняя" in text, text
    assert not list((case.server / "releases").rglob("*.partial"))
    case.verify(None, MARKER, 0)

    def reading(name, seconds):
        """A session like the one of the snapshot timer: it holds a shared lock on a table the migration changes."""
        reader = subprocess.Popen(["docker", "compose", "exec", "-T", "-e", "PGAPPNAME=" + name, "postgres", "psql", "-XAtq", "-U", "platform", "-c",
                                   f"BEGIN; LOCK TABLE stand.samples IN ACCESS SHARE MODE; SELECT pg_sleep({seconds}); COMMIT"],
                                  cwd=case.server, env=case.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while case.psql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name = '{name}'") != "1":
            assert reader.poll() is None
            time.sleep(0.2)
        return reader

    number = len(case.runs) - 1
    (case.checkout / f"apps/server/modules/stand/migrations/9{number:02}-rehearsal.sql").write_text(
        "ALTER TABLE stand.samples ADD COLUMN note text;\n" + UPDATE)
    case.publish("Synthetic blocked release", UPDATE)
    reader, started = reading("unknown", 100), time.monotonic()
    text = case.deploy("apply", ok=False)
    reader.wait()
    assert "lock timeout" in text and "работает прежняя" in text and time.monotonic() - started < 90, text
    case.verify(None, MARKER, 0)

    case.publish("Synthetic release that breaks the return", UPDATE, "USER root\nRUN echo 'process.exit(1)' > /app/dist/apps/web/web.js\nUSER node")
    fault.write_text("power loss")
    case.deploy("apply", ok=False)
    assert not fault.exists()
    wait_idle(case)
    assert "Незавершённый выпуск: нет" not in case.deploy("status")
    case.deploy("rollback")
    case.verify(None, MARKER, 0)

    last = case.publish("Synthetic release after a copy", UPDATE)
    reader = reading("pg_dump", 20)
    text = case.deploy("apply")
    assert reader.wait() == 0 and text.index("Жду") < text.index("Вход закрыт"), text
    case.verify(last, MARKER + " updated" * 4, 4)


@contextmanager
def watching(case, line):
    """Start apply in its own process group and stop at a line of its output."""
    with subprocess.Popen([sys.executable, "tools/deploy.py", "apply"], cwd=case.checkout, env=case.env, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True) as process:
        seen = []
        for text in process.stdout:
            seen.append(text)
            if line in text:
                break
        else:
            raise AssertionError("".join(seen))
        yield process


def kill_while_migrating(case):
    """Kill the host script when the migration already works in the real database. Return the volume of its container."""
    with watching(case, "Копия базы сохранена") as process:
        while case.psql("SELECT count(*) FROM pg_stat_activity WHERE datname = 'platform' AND wait_event = 'PgSleep'") != "1":
            assert process.poll() is None
            time.sleep(0.1)
        volume = case.run("docker", "inspect", "--format", '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}',
                          case.project + "-release-migrate").stdout.strip()
        assert volume
        # With its Docker client, which would otherwise hold the lock until the migration ends. The container works on.
        os.killpg(int((case.server / "releases/lock").read_text()), signal.SIGKILL)
        process.wait()
    return volume


def wait_idle(case):
    deadline = time.monotonic() + 120
    while "сервер работает" in case.deploy("status"):
        assert time.monotonic() < deadline, "Сервер не закончил выпуск"
        time.sleep(1)


def rehearse(name, scenario):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temporary:
        case = Rehearsal(Path(temporary).resolve())
        started = time.monotonic()
        try:
            case.prepare()
            print(f"  подготовка: {time.monotonic() - started:.0f} с", flush=True)
            scenario(case)
        except BaseException:
            # Synthetic settings only: the logs carry no private value.
            print(case.run("docker", "compose", "logs", "--no-color", "--tail", "15", check=False).stdout[-5000:], file=sys.stderr)
            for log in sorted((case.server / "releases").glob("*.log")):
                print(log.name, log.read_text()[-3000:], sep="\n", file=sys.stderr)
            raise
        finally:
            case.clean()
    print(f"PASS: {name}, {time.monotonic() - started:.0f} с", flush=True)


if __name__ == "__main__":
    scenarios = {name.removeprefix("scenario_"): value for name, value in list(globals().items()) if name.startswith("scenario_")}
    parser = argparse.ArgumentParser()
    parser.add_argument("scenarios", nargs="+", choices=scenarios, metavar="scenario", help=", ".join(scenarios))
    os.umask(0o022)  # ./stand heavy hides new files, and the image copies modes from the checkout.
    for chosen in parser.parse_args().scenarios:
        rehearse(chosen, scenarios[chosen])
