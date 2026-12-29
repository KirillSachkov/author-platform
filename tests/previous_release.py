"""Which release a rollback returns after this change, and which of its own tests prove that it works."""
import re
import subprocess
import sys

MAIN = "origin/main"


def git(root, *args):
    return subprocess.run(["git", *args], cwd=root, check=True, stdout=subprocess.PIPE, text=True).stdout.strip()


def known(root, *args):
    return subprocess.run(["git", *args], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def previous_commit(root):
    """The last commit of main before the change in HEAD.

    The newest main without this change is what matters. A branch has not reached main, so that is its tip;
    a commit of main itself, checked after a merge or at night, has its first parent there. HEAD and that
    main part at the release from which the change was made: later work of main is not in HEAD, and its
    migrations are not in the database of HEAD.
    """
    if git(root, "rev-parse", "--is-shallow-repository") == "true":
        sys.exit("Предыдущий выпуск не выбрать: неполная история Git, нужен fetch-depth: 0")
    if not known(root, "rev-parse", "--verify", "--quiet", MAIN + "^{commit}"):
        sys.exit(f"Предыдущий выпуск не выбрать: нет ветки {MAIN}")
    head = git(root, "rev-parse", "HEAD")
    for commit in git(root, "rev-list", "--first-parent", MAIN).splitlines():
        if not known(root, "merge-base", "--is-ancestor", head, commit):
            return git(root, "merge-base", head, commit)
    sys.exit("Нет предыдущего выпуска: main начинается с этого коммита")


# What must keep working after a rollback, each by the previous release's own test. The first name that
# exists there is run. Renaming a script: put the new name before the old one, the next change still needs it.
CHECKS = {
    "вход по почте и через бота": ("tests/telegram-stand.py",),
    "открытие своего курса и урока": ("tests/learner-programme-stand.py",),
    "покупка и выдача прав рабочим процессом": ("tests/commerce-stand.py",),
}
# The controlled bank and communities, in this order. They write one private file for the purchase.
PROFILES = {
    "профиль банка": ("tests/commerce-profile.py",),
    "профиль сообществ": ("tests/community-profile.py",),
}
MIGRATIONS = "apps/server/modules/"


def scripts(root, previous, wanted):
    """The scripts of the previous release, or a failure: a check that is not there proves nothing."""
    found = {what: next((name for name in names if known(root, "cat-file", "-e", f"{previous}:{name}")), None)
             for what, names in wanted.items()}
    missing = [f"{what}: {', '.join(wanted[what])}" for what, name in found.items() if not name]
    if missing:
        sys.exit("\n".join([f"В предыдущем выпуске {previous[:8]} нет проверок, исправь tests/previous_release.py:", *missing]))
    return found


def new_migrations(root, previous):
    paths = git(root, "diff", "--name-only", "--no-renames", "--diff-filter=A", previous, "HEAD", "--", MIGRATIONS)
    return [path.removeprefix(MIGRATIONS) for path in paths.splitlines() if re.search(r"/migrations/[^/]+\.sql$", path)]
