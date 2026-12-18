"""Own each browser on the task worktree, including disposable recovery clones."""

from http.cookies import SimpleCookie
import json
from shutil import which
import struct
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


def wait_for_layout(browser):
    """Wait for real layout before measuring it, without waiting on infinite spinners."""
    browser(
        "wait",
        "--fn",
        """document.readyState === 'complete' && document.fonts.status === 'loaded' &&
            !document.getAnimations().some(a => a.playState === 'running' &&
                 Number.isFinite(a.effect?.getComputedTiming().endTime))""",
    )


def capture_viewport(browser, file, width, height):
    wait_for_layout(browser)
    metrics = browser(
        "eval", "[innerWidth, innerHeight, document.documentElement.scrollWidth]", "--json"
    )
    w, h, content = json.loads(metrics)["data"]["result"]
    assert (w, h) == (width, height) and content <= width, (file.name, width, w, h, content)
    browser("screenshot", str(file.resolve()))
    with file.open("rb") as stream:
        header = stream.read(24)
    assert header.startswith(b"\x89PNG\r\n\x1a\n")
    pixels = struct.unpack(">II", header[16:24])
    assert pixels == (width, height), (file.name, width, height, pixels)
