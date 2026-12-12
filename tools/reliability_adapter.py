#!/usr/bin/env python3
"""Receive a paired point over a private SSH wrapper. Restore only in a new networkless database."""

import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import time
from uuid import uuid4

import backup
from reliability import require
from reliability_source import sample, database, inventory


def receive(source, point):
    expected = {*backup.FILES, "sources.tar", "backup.json", "sample.json"}
    point.mkdir(mode=0o700)
    with subprocess.Popen([source, "snapshot"], stdout=subprocess.PIPE) as stream:
        with tarfile.open(fileobj=stream.stdout, mode="r|") as archive:
            for member in archive:
                require(member.name in expected and member.isfile())
                expected.remove(member.name)
                with (point / member.name).open("xb") as target:
                    shutil.copyfileobj(archive.extractfile(member), target)
        stream.stdout.read()
        require(stream.wait() == 0 and not expected)
    record = json.loads((point / "sample.json").read_text())
    for name in ("sources", "objects"):
        require(inventory(point / (name + ".tar"), []) == record["fingerprints"][name])
    (point / "sample.json").unlink()
    return record


def restore(point):
    compose = Path(__file__).resolve().parents[1] / "compose.yaml"
    image = compose.read_text().splitlines()[0].split()[-1]
    require(re.fullmatch("postgres:[a-z0-9.-]+@sha256:[a-f0-9]{64}", image))
    container = "recovery-" + uuid4().hex
    try:
        subprocess.run(
            [
                "docker",
                "run",
                "-d",
                "--name",
                container,
                "--pull",
                "never",
                "--network",
                "none",
                "--tmpfs",
                "/var/lib/postgresql:rw,noexec,nosuid,size=512m",
                "--memory",
                "768m",
                "-e",
                "POSTGRES_USER=platform",
                "-e",
                "POSTGRES_HOST_AUTH_METHOD=trust",
                image,
                "-c",
                "listen_addresses=",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        psql = database(container)
        for _ in range(90):
            if subprocess.run([*psql, "-c", "SELECT 1"], capture_output=True).returncode == 0:
                # The image's temporary init server is also reachable over a Unix socket.
                if (
                    subprocess.check_output(["docker", "exec", container, "cat", "/proc/1/comm"]).strip()
                    == b"postgres"
                ):
                    break
            time.sleep(0.5)
        else:
            raise TimeoutError()
        with (point / "database.dump").open("rb") as dump:
            subprocess.run(
                [
                    "docker",
                    "exec",
                    "-i",
                    container,
                    "pg_restore",
                    "--single-transaction",
                    "--no-owner",
                    "--no-acl",
                    "-U",
                    "platform",
                    "-d",
                    "platform",
                ],
                stdin=dump,
                check=True,
            )
        record, references = sample(psql)
        record["fingerprints"].update(
            objects=inventory(point / "objects.tar", references), sources=inventory(point / "sources.tar", [])
        )
        record["isolated"] = True
        return record
    finally:
        subprocess.run(["docker", "rm", "-fv", container], stdout=subprocess.DEVNULL, check=True)


def interrupted(*_):
    raise TimeoutError()


if __name__ == "__main__":
    action = sys.argv[1]
    source = os.environ["RELIABILITY_SOURCE"]
    if action in ("probe", "report"):
        os.execv(source, [source, action])
    require(action in ("snapshot", "restore"))
    directory = Path(sys.argv[2])
    if action == "restore":
        # Give the adapter time to destroy the temporary volume before the watchdog's hard timeout.
        signal.signal(signal.SIGTERM, interrupted)
        signal.signal(signal.SIGALRM, interrupted)
        signal.alarm(570)
    print(json.dumps(receive(source, directory) if action == "snapshot" else restore(directory)))
