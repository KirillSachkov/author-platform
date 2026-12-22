"""Load a sanitised copy into the caller's own running stand and return from a failed start."""
import hashlib
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import pty
import pwd
import shutil
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
options = ["--light"] if os.environ.get("TEST_LIGHT_STAND") else []


def stand(*command, check=True, **changes):
    result = subprocess.run(["./stand", *command, *options], cwd=root, env={**os.environ, **changes},
                            text=True, capture_output=True)
    if check and result.returncode:
        raise AssertionError(result.stderr[-3000:])
    return json.loads(result.stdout) if check else result


def docker(*command):
    return subprocess.check_output(["docker", *command], text=True).strip()


def sql(statement):
    return docker("exec", project + "-postgres-1", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "platform", "-c",
                  statement)


def objects():
    return docker("exec", project + "-api-1", "sh", "-c", "cd /var/lib/material-objects && find . -type f | sort").split()


def saved_text(backup):
    with (Path(backup) / "database.dump").open("rb") as dump:
        return subprocess.run(["docker", "exec", "-i", project + "-postgres-1", "pg_restore", "--data-only", "-f", "-"],
                              stdin=dump, capture_output=True, check=True).stdout.decode()


def sample(status):
    with urlopen(status["url"] + "/api/v1/stand", timeout=5) as response:
        return json.load(response)["sample"]


def request(path, session="", body=None, **headers):
    headers.update({"Content-Type": "application/json", "Origin": address, "Cookie": session})
    try:
        response = urlopen(Request(address + path, json.dumps(body).encode() if body else None, headers), timeout=15)
    except HTTPError as error:
        response = error
    with response:
        return response.status, response.headers, response.read()


def sign_in(role):
    status, headers, _ = request("/api/v1/auth/local-role", body={"role": role})
    assert status == 200, (role, status)
    cookies = SimpleCookie()
    for item in headers.get_all("Set-Cookie", []):
        cookies.load(item)
    return "; ".join(f"{key}={item.value}" for key, item in cookies.items() if item.value)


def account(session):
    return json.loads(request("/api/v1/account", session)[2])["accountId"]


def recorded_lesson():
    """Publish a course whose only lesson has a recording served by the source web."""
    author = sign_in("author")

    def command(action, **fields):
        status, _, reply = request("/api/v1/courses", author, {"action": action, **fields})
        assert status == 200, (action, status, reply)
        return json.loads(reply)
    course = command("create", title="Курс источника")
    lesson = command("addLesson", courseId=course["id"], version=course["version"], title="Урок с записью",
                     text="Здесь запись урока", publish=True)["materialId"]
    command("publishProgramme", courseId=course["id"], version=command("read", courseId=course["id"])["course"]["version"])
    for table in ("materials_drafts", "materials_publications"):
        sql(f"UPDATE {table} SET blocks=jsonb_set(blocks,'{{0,body,style}}','\"markdown\"') WHERE id='{lesson}'")
    block, text = sql(f"SELECT blocks->0->>'id',blocks->0->'body'->>'text' FROM materials_publications "
                      f"WHERE id='{lesson}'").split("|")
    return lesson, block, {block: dict(
        material=lesson, digest=hashlib.sha256(text.encode()).hexdigest(), url="https://school.example/lesson",
        chapters=[dict(start=0, title="Начало"), dict(start=5400, title="Итоги")])}


def check_player(lesson, block):
    learner, path = sign_in("buyer"), "/recordings/" + block
    status, _, page = request("/lessons/" + lesson, learner)
    assert status == 200 and f'src="{path}.mp4"'.encode() in page and b'data-seek="5400"' in page
    status, headers, part = request(path + ".mp4", learner, Range="bytes=0-99")
    assert status == 206 and len(part) == 100 and part[4:8] == b"ftyp", (status, part)
    size = (root / "tools/stand_recording/stand-in.mp4").stat().st_size
    assert headers["Content-Range"] == f"bytes 0-99/{size}"
    status, _, poster = request(path + ".jpg", learner)
    assert status == 200 and poster == (root / "tools/stand_recording/stand-in.jpg").read_bytes()
    for guest in ("", sign_in("guest")):
        assert request(path + ".mp4", guest, Range="bytes=0-99")[0] == 404


before = stand("status")
assert before["owned"] and before["health"] == "ready", before
assert before["data"] == {"source": "synthetic"}
project, address = before["project"], before["url"]

with tempfile.TemporaryDirectory() as private:
    private = Path(private)
    source = private / "objects/00000000-0000-4000-8000-0000000000e1"
    source.mkdir(parents=True)
    (source / "picture").write_bytes(b"synthetic image")
    config = private / "source.json"
    config.write_text(json.dumps(dict(ssh="synthetic", directory="/srv/school", objects="/srv/school/objects")))
    config.chmod(0o600)
    tools = private / "bin"
    tools.mkdir()
    (tools / "ssh").write_text(f"""#!/bin/sh
for remote; do :; done
case "$remote" in
  *REVISION*) echo {"c" * 40} ;;
  *RECORDING_LINKS*) cat '{private}/links.json' ;;
  *pg_dump*) docker exec {project}-postgres-1 pg_dump -U platform -Fc platform ;;
  *tar*) tar -C '{private}/objects' -cf - . ;;
  *) exit 99 ;;
esac
""")
    (tools / "ssh").chmod(0o700)
    env = dict(STAND_DATA_DIR=str(private / "data"), STAND_DATA_CONFIG_FILE=str(config),
               PATH=str(tools) + os.pathsep + os.environ["PATH"])

    sql("""UPDATE stand.samples SET title='Урок источника';
      INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES
       ('school-owner','Автор школы','author@studio.example',true,now(),now()),
       ('anna','Анна','anna@people.example',true,now(),now());
      INSERT INTO identity.author(user_id) VALUES ('school-owner') ON CONFLICT(singleton) DO UPDATE SET user_id='school-owner'""")
    lesson, block, links = recorded_lesson()
    (private / "links.json").write_text(json.dumps(links))
    # A synthetic stand has no recordings.
    learner = sign_in("buyer")
    assert b"<video" not in request("/lessons/" + lesson, learner)[2]
    assert request("/recordings/" + block + ".mp4", learner)[0] == 404
    options, chosen = [], options
    copy = stand("data", "pull", **env)
    options = chosen
    sql("""UPDATE stand.samples SET title='Локальный урок'""")
    docker("exec", project + "-api-1", "sh", "-c",
           "mkdir -p /var/lib/material-objects/local && echo local > /var/lib/material-objects/local/file")
    files = objects()
    prepared = Path(pwd.getpwuid(os.getuid()).pw_dir) / ".local/state/author-platform" / project

    # Records of real people never meet an external provider.
    def private_file(name, text):
        path = private / name
        path.write_text(text)
        path.chmod(0o600)
        return str(path)
    providers = (
        ("только с локальной почтой", dict(STAND_SMTP_CONFIG_FILE=private_file("mail.json", "{}"))),
        ("только с локальной почтой", dict(STAND_BANK_CONFIG_FILE=private_file("bank.env", "TBANK_TERMINAL=synthetic\n"))),
        ("только с локальной почтой", dict(STAND_TELEGRAM_CONFIG_FILE=private_file(
            "telegram.json", '{"bot_id": "5550002", "bot_username": "synthetic_bot"}'))),
        ("Kinescope", dict(STAND_KINESCOPE_CONFIG_FILE=private_file(
            "delete.env", "KINESCOPE_PROJECT_ID=00000000-0000-4000-8000-000000000034\nexport KINESCOPE_DELETE_TOKEN=synthetic\n"))),
        ("Kinescope", dict(STAND_KINESCOPE_CONFIG_FILE=private_file("bank-inside.env", "TBANK_PASSWORD=synthetic\n"))))

    def refuse_providers(*command, **changes):
        for reason, setting in providers:
            refused = stand(*command, check=False, **changes, **setting)
            assert refused.returncode and reason in refused.stderr, (setting, refused.stderr[-2000:])
            assert "synthetic" not in refused.stderr, setting
    refuse_providers("data", "load", **env)
    assert sample(stand("status")) == "Локальный урок"

    # A controlled docker fails or ends the controller at one chosen moment after the swap.
    real, fault = shutil.which("docker"), private / "fault"
    (tools / "docker").write_text(f"""#!/bin/sh
swapped() {{
  '{real}' exec {project}-postgres-1 psql -XAtq -U platform -d postgres -c "SELECT datname FROM pg_database" |
    grep -q platform_previous
}}
fault=$(cat '{fault}' 2>/dev/null)
case "$*" in
  *"pg_dump -U platform -Fc platform")
    [ -z "$('{real}' ps -q --filter name={project}-api-1)" ] || touch '{private}/written'
    if [ "$fault" = backup ] && ! swapped; then rm '{fault}'; kill -9 $PPID; exit 1; fi ;;
  *" up -d --wait postgres") ;;
  *" up -d "*)
    if swapped; then case "$fault" in
      start) rm '{fault}'; exit 1 ;;
      kill) rm '{fault}'; kill -9 $PPID; exit 1 ;;
      hangup) rm '{fault}'; sleep 20; exit 1 ;;
      copy|backup) exit 1 ;;
      rollback) echo stop > '{fault}'; exit 1 ;;
    esac; elif [ "$fault" = copy ]; then echo rollback > '{fault}'; fi ;;
  *" stop web "*) [ "$fault" != stop ] || {{ rm '{fault}'; exit 1; }} ;;
esac
exec '{real}' "$@"
""")
    (tools / "docker").chmod(0o700)

    def failed_load(moment):
        fault.write_text(moment)
        failed = stand("data", "load", check=False, **env)
        assert failed.returncode and not fault.exists(), failed.stderr[-2000:]

    def closed_terminal():
        """Load from a terminal that closes right after the swap."""
        fault.write_text("hangup")
        child, terminal = pty.fork()
        if not child:
            os.chdir(root)
            os.execve("./stand", ["./stand", "data", "load", *options], {**os.environ, **env})
        os.set_blocking(terminal, False)
        while fault.exists():
            assert os.waitpid(child, os.WNOHANG)[0] == 0
            try:
                os.read(terminal, 65536)
            except BlockingIOError:
                time.sleep(.1)
        os.close(terminal)
        assert os.waitpid(child, 0)[1]

    closed_terminal()
    restored = stand("status")
    assert restored["health"] == "ready" and restored["data"] == {"source": "synthetic"}, restored
    assert sample(restored) == "Локальный урок"

    # The first service start after the swap fails. The stand returns with its own data.
    failed_load("start")
    restored = stand("status")
    assert restored["health"] == "ready" and restored["data"] == {"source": "synthetic"}, restored
    assert sample(restored) == "Локальный урок" and set(files) <= set(objects())
    assert not list(prepared.glob("recordings-*"))
    assert sql("SELECT email FROM identity.\"user\" WHERE id='anna'") == "anna@people.example"
    # A record written after the backup would be lost by the swap.
    assert not (private / "written").exists()

    def waiting():
        """The own data still kept beside the copy after an interruption."""
        return docker("exec", project + "-postgres-1", "psql", "-XAtq", "-U", "platform", "-d", "platform_previous", "-c",
                      "SELECT title FROM stand.samples")
    # The controller dies right after the swap.
    failed_load("kill")
    assert waiting() == "Локальный урок"
    # The repeated load returns the own data and dies during its backup. The record names the data truly.
    failed_load("backup")
    assert stand("status")["data"] == {"source": "synthetic"}
    failed_load("kill")
    # The copy left in place does not start. The repeated load returns the own data first. Its rollback fails too.
    failed_load("copy")
    assert waiting() == "Локальный урок"

    loaded = stand("data", "load", **env)
    assert loaded["health"] == "ready" and loaded["project"] == project
    assert loaded["data"]["source"] == "copy" and loaded["data"]["created"] == copy["created"]
    assert loaded["telegramMode"] == "controlled" and loaded["mailMode"] == "local"
    assert sample(loaded) == "Урок источника"
    assert sql("SELECT email FROM identity.\"user\" WHERE id='anna'").endswith("@copy.example.test")
    assert set(files) <= set(objects())
    assert "./00000000-0000-4000-8000-0000000000e1/picture" in objects()
    assert sql("SELECT count(*) FROM pg_database WHERE datname LIKE 'platform_%'") == "0"
    subprocess.run(["python3", "tools/backup.py", loaded["backup"]], cwd=root, check=True, capture_output=True)
    kept = Path(loaded["backup"], "database.dump").read_bytes()
    own = saved_text(loaded["backup"])
    assert "Локальный урок" in own and "anna@people.example" in own and "copy.example.test" not in own

    # A copy without its own mark cannot be told from own data, so nothing is replaced.
    mark = docker("exec", project + "-postgres-1", "psql", "-XAtq", "-U", "platform", "-c",
                  "SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='platform'")
    sql("COMMENT ON DATABASE platform IS NULL")
    refused = stand("data", "load", check=False, **env)
    assert refused.returncode and "без отметки" in refused.stderr and "data-backup" in refused.stderr, refused.stderr[-2000:]
    assert stand("status")["health"] == "ready"
    sql("COMMENT ON DATABASE platform IS '" + mark + "'")

    # The stand remembers its data, so a later up keeps the same protection.
    refuse_providers("up")

    # The next copy replaces the changes made on the present one. The backup of the own data stays.
    sql("UPDATE stand.samples SET title='Правка копии'")
    again = stand("data", "load", **env)
    assert sample(again) == "Урок источника" and again["backup"] == loaded["backup"]
    assert Path(again["backup"], "database.dump").read_bytes() == kept
    loaded = again

    # The panel signs in the assigned author of the source and a synthetic learner.
    address = loaded["url"]
    assert account(sign_in("author")) == "school-owner" and account(sign_in("buyer")) == "local-learner"
    check_player(lesson, block)
    assert len(list(prepared.glob("recordings-*"))) == 1
    stand("stop")
    address = stand("up")["url"]
    check_player(lesson, block)

print(json.dumps(dict(revision=loaded["revision"], loaded=True, rollback=True, repeated=True, providersRefused=True, recordings=True)))
