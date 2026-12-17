"""Own each browser on the task worktree, including disposable recovery clones."""

from http.cookies import SimpleCookie
import json
from shutil import which
import subprocess


def browser_command(prefix, *, worktree=None):
    def run(*args):
        return subprocess.check_output(args, cwd=worktree, text=True).strip()

    session = run("agent-browser", "session", "id", "--scope", "worktree", "--prefix", prefix)
    namespace = "kirill-agents"
    if which("agent-worktree"):
        run("agent-worktree", "own", "--browser", namespace + "/" + session)
    return ["agent-browser", "--namespace", namespace, "--session", session]


def sign_in(browser, web, cookie):
    commands = [
        ["cookies", "set", row.key, row.value, "--url", web, "--http-only"]
        for row in SimpleCookie(cookie).values()
    ]
    assert commands
    subprocess.run(
        [*browser, "batch", "--json", "--bail", "--omit-command"],
        input=json.dumps(commands),
        capture_output=True,
        text=True,
        check=True,
    )
