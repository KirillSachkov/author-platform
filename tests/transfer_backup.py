"""Exercise the platform's logical dump/restore format on an isolated database."""

import subprocess
from uuid import uuid4

from identity_fixture import db, output


COUNTS = """SELECT (SELECT count(*) FROM access_purchase_rights),
              (SELECT count(*) FROM identity."user"),
              (SELECT count(*) FROM transfer_alias),
              (SELECT count(*) FROM transfer_ledger),
              (SELECT count(*) FROM learning_lessons),
              (SELECT count(*) FROM learning_positions),
              (SELECT count(*) FROM learning_bookmarks)"""


def restored_transfer(command, source, before):
    replica = "transfer_" + uuid4().hex
    target = ["docker", "exec", "-i", db]
    auth = ["-U", "platform"]

    def inspect():
        return output(
            *target,
            "psql",
            *auth,
            "-d",
            replica,
            "-XAt",
            "-v",
            "ON_ERROR_STOP=1",
            data=COUNTS,
        )

    output(*target, "createdb", *auth, replica)
    try:
        # Keep the dump in a pipe, never in the evidence directory.
        with subprocess.Popen(
            [*target, "pg_dump", *auth, "-Fc", "platform"], stdout=subprocess.PIPE
        ) as dump:
            subprocess.run(
                [
                    *target,
                    "pg_restore",
                    *auth,
                    "-d",
                    replica,
                    "--single-transaction",
                    "--no-owner",
                    "--no-acl",
                ],
                stdin=dump.stdout,
                check=True,
                timeout=90,
            )
            assert dump.wait(timeout=15) == 0
        applied = inspect()
        assert applied != before
        again = command("preview", source, replica=replica)
        assert again["canApply"] and not again["changes"]["preserve"], again["changes"]
        command("apply", source, again["confirmation"], replica=replica)
        assert inspect() == applied
        undo = command("preview-rollback", source, replica=replica)
        assert undo["canApply"] and not undo["changes"]["preserve"], undo["changes"]
        command("undo", source, undo["confirmation"], replica=replica)
        assert inspect() == before
    finally:
        output(*target, "dropdb", *auth, replica)
