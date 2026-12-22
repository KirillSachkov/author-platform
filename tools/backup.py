"""Create and verify paired PostgreSQL / immutable material object backups."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile

FILES = ("database.dump", "objects.tar")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect(directory, max_hours=None):
    manifest = json.loads((directory / "backup.json").read_text())
    if (manifest["format"] != 1 or not re.fullmatch("[0-9a-f]{40}", manifest["revision"])
            or set(manifest["files"]) != set(FILES)):
        raise ValueError("Неверный формат копии")
    for name in FILES:
        if digest(directory / name) != manifest["files"][name]:
            raise ValueError("Неверная контрольная сумма " + name)
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(manifest["created"])).total_seconds()
    if age < 0 or (max_hours is not None and age > max_hours * 3600):
        raise ValueError("Проверь дату копии")
    return manifest


def create(directory, state, compose, lock, stopped=False):
    if directory.exists():
        raise ValueError("Выбери новый каталог резервной копии")
    created = datetime.now(timezone.utc).isoformat()
    with tempfile.TemporaryDirectory(dir=directory.parent) as scratch:
        stage = Path(scratch) / "backup"
        stage.mkdir(mode=0o700)
        # A committed DB reference can only point to an already written immutable object.
        with (stage / FILES[0]).open("xb") as dump:
            compose(state, "exec", "-T", "postgres", "pg_dump", "-U", "platform",
                    "-Fc", "platform", stdout=dump, lock=lock)
        with (stage / FILES[1]).open("xb") as archive:
            api = ("run", "--rm", "-T", "--no-deps", "api") if stopped else ("exec", "-T", "api")
            compose(state, *api, "tar", "-C", "/var/lib/material-objects",
                    "-cf", "-", ".", stdout=archive, lock=lock)
        manifest = dict(format=1, revision=state["revision"], created=created,
                        files={name: digest(stage / name) for name in FILES})
        (stage / "backup.json").write_text(json.dumps(manifest))
        stage.rename(directory)
    return manifest


def restore(directory, state, compose, lock):
    compose(state, "up", "-d", "--wait", "postgres", lock=lock)
    with (directory / FILES[0]).open("rb") as dump:
        compose(state, "exec", "-T", "postgres", "pg_restore", "--clean", "--if-exists", "--single-transaction",
                "--no-owner", "--no-acl", "-U", "platform", "-d", "platform", stdin=dump, lock=lock)
    with (directory / FILES[1]).open("rb") as archive:
        compose(state, "run", "--rm", "-T", "--no-deps", "api", "tar", "-C",
                "/var/lib/material-objects", "-xf", "-", stdin=archive, lock=lock)


def reconcile(state, compose):
    # One read-only statement gives the operator IDs from the same database snapshot.
    query = """SELECT coalesce(json_agg(item), '[]') FROM (
      SELECT row_to_json(q) AS item FROM commerce_recovery_queue q
      UNION ALL SELECT row_to_json(q) FROM funnels.recovery_queue q
      UNION ALL SELECT row_to_json(q) FROM identity.recovery_queue q
      UNION ALL SELECT row_to_json(q) FROM materials_recovery_queue q
      UNION ALL SELECT row_to_json(q) FROM community_recovery_queue q
    ) work"""
    return json.loads(compose(state, "exec", "-T", "-e", "PGOPTIONS=-c default_transaction_read_only=on",
                              "postgres", "psql", "-XAt",
                              "-U", "platform", "-d", "platform", "-c", query, capture=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Проверить целостность и свежесть копии")
    parser.add_argument("directory", type=Path)
    parser.add_argument("--max-hours", type=int, default=24)
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.directory, args.max_hours)))
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(str(error))
