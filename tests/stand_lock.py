"""Pause a public stand operation with a fixture-owned PostgreSQL lock."""

from contextlib import contextmanager
import subprocess

from cabinet_fixture import db


@contextmanager
def hold_lock(statement):
    with subprocess.Popen(
        ["docker", "exec", "-i", db, "psql", "-XAtq", "-U", "platform", "-v", "ON_ERROR_STOP=1"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as holder:
        holder.stdin.write("BEGIN; " + statement + ";\n\\echo locked\n")
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == "locked"
        try:
            yield
        finally:
            holder.stdin.write("ROLLBACK;\n\\q\n")
            holder.stdin.flush()
            holder.wait(timeout=5)
