"""Load a sanitised copy into the caller's own running stand and return from a failed start."""
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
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


def sample(status):
    with urlopen(status["url"] + "/api/v1/stand", timeout=5) as response:
        return json.load(response)["sample"]


before = stand("status")
assert before["owned"] and before["health"] == "ready", before
assert before["data"] == {"source": "synthetic"}
project = before["project"]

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
    options, chosen = [], options
    copy = stand("data", "pull", **env)
    options = chosen
    sql("""UPDATE stand.samples SET title='Локальный урок'""")
    docker("exec", project + "-api-1", "sh", "-c",
           "mkdir -p /var/lib/material-objects/local && echo local > /var/lib/material-objects/local/file")
    files = objects()

    # Records of real people never meet an external provider.
    mail = private / "mail.json"
    mail.write_text("{}")
    mail.chmod(0o600)
    refused = stand("data", "load", check=False, STAND_SMTP_CONFIG_FILE=str(mail), **env)
    assert refused.returncode and "только с локальной почтой" in refused.stderr, refused.stderr[-2000:]
    assert sample(stand("status")) == "Локальный урок"

    # The first service start after the swap fails. The stand returns with its own data.
    real = shutil.which("docker")
    (tools / "docker").write_text(f"""#!/bin/sh
case "$*" in
  *" up -d "*) if '{real}' exec {project}-postgres-1 psql -XAtq -U platform -d postgres -c \\
      "SELECT datname FROM pg_database" | grep -q platform_previous && [ ! -e '{private}/failed' ]; then
    touch '{private}/failed'; exit 1; fi ;;
esac
exec '{real}' "$@"
""")
    (tools / "docker").chmod(0o700)
    failed = stand("data", "load", check=False, **env)
    assert failed.returncode and (private / "failed").exists(), failed.stderr[-2000:]
    restored = stand("status")
    assert restored["health"] == "ready" and restored["data"] == {"source": "synthetic"}, restored
    assert sample(restored) == "Локальный урок" and set(files) <= set(objects())
    assert sql("SELECT email FROM identity.\"user\" WHERE id='anna'") == "anna@people.example"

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

    # The stand remembers its data, so a later up keeps the same protection.
    refused = stand("up", check=False, STAND_SMTP_CONFIG_FILE=str(mail))
    assert refused.returncode and "только с локальной почтой" in refused.stderr, refused.stderr[-2000:]
    video = private / "video.env"
    video.write_text("KINESCOPE_PROJECT_ID=00000000-0000-4000-8000-000000000034\nKINESCOPE_API_TOKEN=synthetic\n")
    video.chmod(0o600)
    refused = stand("up", check=False, STAND_KINESCOPE_CONFIG_FILE=str(video))
    assert refused.returncode and "Kinescope" in refused.stderr, refused.stderr[-2000:]

    # The panel signs in the assigned author of the source and a synthetic learner.
    def account(role):
        request = Request(loaded["url"] + "/api/v1/auth/local-role", json.dumps({"role": role}).encode(),
                          {"Content-Type": "application/json", "Origin": loaded["url"]})
        with urlopen(request, timeout=10) as response:
            cookies = SimpleCookie()
            for item in response.headers.get_all("Set-Cookie", []):
                cookies.load(item)
        session = "; ".join(f"{key}={item.value}" for key, item in cookies.items() if item.value)
        with urlopen(Request(loaded["url"] + "/api/v1/account", headers={"Cookie": session}), timeout=10) as response:
            return json.load(response)["accountId"]

    assert account("author") == "school-owner"
    assert account("buyer") == "local-learner"

print(json.dumps(dict(revision=loaded["revision"], loaded=True, rollback=True, providersRefused=True)))
