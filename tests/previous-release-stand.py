"""Run the previous release on the database of this one, as after `deploy.py rollback`.

This revision starts first and migrates the database. Then the previous web, API, worker and bot replace
it on the same database and pass their own tests. Everything happens in a clone inside .ci with a stand
of its own, which is removed at the end.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from previous_release import CHECKS, PROFILES, git, new_migrations, previous_commit, scripts

ROOT = Path(__file__).resolve().parents[1]
CLONE = ROOT / ".ci/previous-release"


def say(text):
    print(text, file=sys.stderr, flush=True)


def run(*command, env=None):
    """Keep stdout for the result of this check."""
    subprocess.run(command, cwd=CLONE, env=env, stdout=sys.stderr, check=True)


def remove():
    if CLONE.exists():
        run("./stand", "finish")
        shutil.rmtree(CLONE)


def return_images(previous):
    """The previous release as a rollback returns it: its code, and no migrations, the database stays as it is."""
    run("git", "checkout", "-q", "--detach", previous)
    runner = CLONE / "tools/migrate.sh"
    if not runner.is_file():
        sys.exit("В предыдущем выпуске нет tools/migrate.sh: неизвестно, как не запускать его миграции")
    runner.write_text("#!/bin/sh\n# A rollback runs no migrations.\n")
    run("git", "-c", "user.name=Stand", "-c", "user.email=stand@example.test", "-c", "commit.gpgsign=false",
        "commit", "-qm", "Previous release without its migrations", "--", "tools/migrate.sh")


def explain():
    """The refusals of PostgreSQL name the table or the column that the previous release misses."""
    status = json.loads(subprocess.check_output(["./stand", "status"], cwd=CLONE, text=True))
    if project := status.get("project"):
        log = subprocess.run(["docker", "logs", project + "-postgres-1"], stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, text=True).stdout.splitlines()
        say("\n".join(["Последние ошибки PostgreSQL:", *[line for line in log if "ERROR:" in line][-10:]]))


if git(ROOT, "status", "--porcelain", "--untracked-files=normal"):
    sys.exit("Сначала сохрани изменения в Git, проверяется точная ревизия")
head, previous = git(ROOT, "rev-parse", "HEAD"), previous_commit(ROOT)
checks, profiles = scripts(ROOT, previous, CHECKS), scripts(ROOT, previous, PROFILES)
migrations = new_migrations(ROOT, previous)
say(f"Предыдущий выпуск: {git(ROOT, 'log', '-1', '--format=%h %s', previous)}")
say("Новые миграции: " + ", ".join(migrations) if migrations else
    "Новых миграций нет: база у выпусков общая, проверяется только возврат образов")

remove()
seconds, started = {}, time.monotonic()


def done(step):
    global started
    seconds[step], started = round(time.monotonic() - started), time.monotonic()
    say(f"Готово за {seconds[step]} с: {step}")


try:
    subprocess.run(["git", "clone", "-q", "--shared", "--no-checkout", str(ROOT), str(CLONE)], check=True)
    run("git", "checkout", "-q", "--detach", head)
    run("./stand", "up")
    done("новый выпуск и его миграции")
    return_images(previous)
    with tempfile.TemporaryDirectory() as private:
        profile = Path(private).resolve() / "bank.env"
        for script in profiles.values():
            run(sys.executable, script, str(profile))
        env = dict(os.environ, STAND_BANK_CONFIG_FILE=str(profile))
        step = "запуск"
        try:
            run("./stand", "up", env=env)
            done("возврат прежних образов")
            for step, script in checks.items():
                run(sys.executable, script, env=env)
                done(step)
        except subprocess.CalledProcessError:
            explain()
            sys.exit(f"Предыдущий выпуск {previous[:8]} не работает на новой базе: {step}. "
                     "После rollback сайт остался бы таким. Новые миграции: " + (", ".join(migrations) or "нет"))
finally:
    remove()
print(json.dumps(dict(revision=head, previous=previous, newMigrations=migrations, passed=list(checks), seconds=seconds),
                 ensure_ascii=False))
