"""Private SSH command on the application node. Only snapshot writes a DB heartbeat."""

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tarfile
import tempfile

import backup
from reliability import require


def inventory(archive, references):
    files = {}
    with tarfile.open(archive, "r:") as entries:
        for member in entries:
            path = Path(member.name)
            require(not path.is_absolute() and ".." not in path.parts)
            if member.isdir():
                continue
            require(member.isfile() and str(path) not in files)
            with entries.extractfile(member) as stream:
                files[str(path)] = hashlib.file_digest(stream, "sha256").hexdigest()
    require(set(references) <= files.keys())
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


TABLES = {
    "materials": ["materials_drafts", "materials_publications"],
    "orders": ["commerce_orders", "commerce_purchase_acceptances", "commerce_attempts"],
    "payments": ["commerce_payments", "commerce_refunds"],
    "purchases": ["commerce_purchases"],
    "rights": [
        "access_purchase_rights",
        "access_club_periods",
        "access_course_grants",
        "access_material_grants",
    ],
}


def checksum(table):
    return f"""(SELECT encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex')
    FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') h FROM {table} t) rows)"""


def sample(psql, snapshot=None):
    columns = [
        "'recordedAt',(SELECT recorded_at FROM stand.recovery_mark)",
        """'references',(SELECT coalesce(json_agg(id::text || '/' || asset),'[]')
              FROM (SELECT id,blocks FROM materials_drafts UNION ALL SELECT id,blocks FROM materials_publications) AS m,
              jsonb_array_elements(blocks) AS block,
              LATERAL (VALUES (block->'body'->>'assetId'),(block->'body'->>'portraitAssetId')) AS files(asset)
              WHERE asset IS NOT NULL)""",
    ]
    for field, tables in TABLES.items():
        columns.append(f"'{field}',json_build_array(" + ",".join(map(checksum, tables)) + ")")
    query = "SET TIME ZONE 'UTC'; SELECT json_build_object(" + ",".join(columns) + ");"
    if snapshot:
        query = (
            f"BEGIN ISOLATION LEVEL REPEATABLE READ; SET TRANSACTION SNAPSHOT '{snapshot}'; "
            + query
            + " COMMIT;"
        )
    row = json.loads(subprocess.check_output([*psql, "-c", query]))
    return dict(
        recordedAt=row["recordedAt"],
        fingerprints={key: hashlib.sha256("".join(row[key]).encode()).hexdigest() for key in TABLES},
    ), row["references"]


def database(container):
    return ["docker", "exec", "-i", container, "psql", "-XAtq", "-U", "platform", "-v", "ON_ERROR_STOP=1"]


def snapshot(project, revision):
    db = project + "-postgres-1"
    psql = database(db)
    originals = Path(os.environ["RELIABILITY_ORIGINALS"]).resolve(strict=True)
    require(originals.is_dir() and originals.parent != originals and any(originals.iterdir()))
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        created = datetime.now(timezone.utc).isoformat()
        with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as session:
            session.stdin.write("""INSERT INTO stand.recovery_mark VALUES(true,clock_timestamp())
            ON CONFLICT(singleton) DO UPDATE SET recorded_at=excluded.recorded_at;
            BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
            SELECT pg_export_snapshot();
            """)
            session.stdin.flush()
            key = session.stdout.readline().strip()
            require(re.fullmatch("[0-9A-Fa-f-]+", key))
            record, references = sample(psql, key)
            with (root / "database.dump").open("xb") as dump:
                subprocess.run(
                    [
                        "docker",
                        "exec",
                        db,
                        "pg_dump",
                        "-U",
                        "platform",
                        "-Fc",
                        "--snapshot=" + key,
                        "platform",
                    ],
                    stdout=dump,
                    check=True,
                )
            session.communicate("ROLLBACK;\n")
            require(session.returncode == 0)
        with (root / "objects.tar").open("xb") as objects:
            subprocess.run(
                [
                    "docker",
                    "exec",
                    project + "-api-1",
                    "tar",
                    "-C",
                    "/var/lib/material-objects",
                    "-cf",
                    "-",
                    ".",
                ],
                stdout=objects,
                check=True,
            )
        with tarfile.open(root / "sources.tar", "w") as archive:
            archive.add(originals, arcname=".")
        record["fingerprints"].update(
            objects=inventory(root / "objects.tar", references), sources=inventory(root / "sources.tar", [])
        )
        (root / "backup.json").write_text(
            json.dumps(
                dict(
                    format=1,
                    revision=revision,
                    created=created,
                    files={name: backup.digest(root / name) for name in backup.FILES},
                )
            )
        )
        (root / "sample.json").write_text(json.dumps(record))
        with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
            for file in root.iterdir():
                archive.add(file, arcname=file.name)


def probe(status, project):
    services = status["services"]
    db = project + "-postgres-1"
    host = (
        socket.gethostname().encode() if project.startswith("lp-") else Path("/etc/machine-id").read_bytes()
    )
    site = status["health"] == "ready"
    if (
        not all(services.get(name) == "healthy" for name in ("web", "api", "postgres"))
        or services.get("ingress", "healthy") != "healthy"
    ):
        site = False
    elif not site and any(value != "healthy" for value in services.values()):
        # stand status stops before the HTTPS request when a different service fails.
        site = None
    checks = dict(
        site=site,
        bot=services.get("telegram") == "healthy",
        critical=services.get("worker") == "healthy",
        backup=None,
        disk=None,
        payments=None,
        access=None,
        mail=None,
        video=None,
    )
    if services.get("postgres") == "healthy":
        checks.update(
            json.loads(
                subprocess.check_output(
                    [
                        *database(db),
                        "-c",
                        """
          SELECT json_build_object(
            'payments', NOT EXISTS(SELECT FROM commerce_attempts WHERE commerce_needs_recheck(status,recheck_order)
                        AND created_at<now()-interval '10 minutes'),
            'access',NOT EXISTS(SELECT FROM commerce_purchases WHERE NOT issued AND revoked_at IS NULL
                      AND paid_at<now()-interval '5 minutes'),
            'mail',NOT EXISTS(SELECT FROM commerce_purchases WHERE mail_state NOT IN ('sent','skipped','suppressed')
                     AND revoked_at IS NULL AND paid_at<now()-interval '15 minutes'),
            'video',NOT EXISTS(SELECT FROM materials_recovery_queue WHERE state IN ('error','failed','unknown','rejected')))""",
                    ]
                )
            )
        )
        df = subprocess.check_output(["docker", "exec", db, "df", "-Pk", "/var/lib/postgresql"], text=True)
        fields = df.splitlines()[-1].split()
        checks["disk"] = int(fields[-2].rstrip("%")) < 90 and int(fields[-3]) >= 1048576
    if not checks["critical"]:
        checks.update(payments=False, access=False, mail=False)
    if status["mailMode"] == "local" and services.get("mailpit") != "healthy":
        checks["mail"] = False
    for name in ("api", "web", "worker", "telegram"):
        if services.get(name) != "healthy":
            continue
        logs = subprocess.check_output(
            ["docker", "logs", "--since", "2m", "--tail", "500", project + "-" + name + "-1"],
            stderr=subprocess.STDOUT,
        )
        if re.search(rb"(?im)^(?:fatal|critical|uncaught|unhandled|.*queue unavailable)", logs):
            checks["critical"] = False
    if status["telegramMode"] == "external":
        # The API carries the same installed ID even while the bot process is down.
        selector = '{{range .Config.Env}}{{$pair := split . "="}}{{if eq (index $pair 0) "TELEGRAM_BOT_ID"}}{{index $pair 1}}{{end}}{{end}}'
        bot_id = int(
            subprocess.check_output(
                ["docker", "inspect", "--format", selector, project + "-api-1"], text=True
            )
        )
    else:
        bot_id = int(os.environ["RELIABILITY_AUTHOR_BOT_ID"])
    return dict(
        revision=status["revision"],
        host=hashlib.sha256(host).hexdigest(),
        botMode=status["telegramMode"],
        botId=bot_id,
        checks=checks,
    )


def main():
    project = os.environ["RELIABILITY_PROJECT"]
    require(re.fullmatch("(ap|lp)-[a-f0-9]{16}", project))
    status = json.loads(
        subprocess.check_output(["./stand", "status"] + (["--light"] if project.startswith("lp-") else []))
    )
    require(status["owned"] and status["project"] == project)
    action = sys.argv[1]
    if action == "probe":
        print(json.dumps(probe(status, project)))
    elif action == "snapshot":
        snapshot(project, status["revision"])
    elif action == "report":
        report = json.load(sys.stdin)
        require(report["revision"] == status["revision"])
        subprocess.run(
            [
                "docker",
                "exec",
                "-i",
                project + "-api-1",
                "sh",
                "-ec",
                'umask 077; tmp=$(mktemp); cat > "$tmp"; mv "$tmp" /tmp/platform-reliability.json',
            ],
            input=json.dumps(report).encode(),
            check=True,
        )
        print(json.dumps(dict(ok=True)))
    else:
        raise ValueError()


if __name__ == "__main__":
    main()
