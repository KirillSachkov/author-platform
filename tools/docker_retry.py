"""Run a Docker command that builds or fetches an image, with one retry for two failures of the infrastructure.

Both names come from red Harness runs whose code was fine. Any other failure is final, so wrap only a build,
a pull or a push here, never a test. A retry leaves a warning in the log and a line in the summary of the run.
"""
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time

FAILURES = {
    # The containerd image store loses a layer while it unpacks another one.
    "parent snapshot does not exist": re.compile(rb"parent snapshot \S+ does not exist"),
    # The registry did not answer. A refusal, such as "denied" or "not found", is an answer.
    "сеть реестра": re.compile(
        rb'"https://(?:ghcr\.io|pkg-containers\.githubusercontent\.com|(?:registry-1|auth)\.docker\.io'
        rb'|production\.cloudflare\.docker\.com|[\w.-]+\.r2\.cloudflarestorage\.com)/[^"]*": [^\n]*'
        rb"(?:Client\.Timeout exceeded|TLS handshake timeout|i/o timeout|timeout awaiting response headers"
        rb"|connection reset by peer|connection refused|no such host|\bEOF\b)"),
}


def failure(text):
    return next((name for name, pattern in FAILURES.items() if pattern.search(text)), None)


def _once(command, live, options):
    """Like subprocess.run, but keep what the command wrote to stderr, showing it at once when `live`."""
    kept = []
    with subprocess.Popen(command, stderr=subprocess.PIPE, **options) as process:
        stream, process.stderr = process.stderr, None

        def read():
            for line in getattr(stream, "buffer", stream):
                kept.append(line)
                if live:
                    os.write(sys.stderr.fileno(), line)

        reader = threading.Thread(target=read)
        reader.start()
        stdout, _ = process.communicate()
        reader.join()
        stream.close()
    return subprocess.CompletedProcess(command, process.returncode, stdout, b"".join(kept))


def _announce(name, command):
    # Only the program and its action: other arguments may be private.
    text = f"Сбой инфраструктуры «{name}», одна повторная попытка: {Path(command[0]).name} {_action(command)}"
    print("::warning::" + text, file=sys.stderr, flush=True)
    # A test may keep the output of its commands to itself. The summary shows the retry anyway.
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as file:
            file.write(f"- {text}\n")


def _action(command):
    known = ("build", "pull", "push", "run", "up", "inspect")
    return next((part for part in command[1:] if part in known), "")


def run(command, *, check=False, capture_output=False, pause=5, **options):
    """subprocess.run for GitHub Actions. Elsewhere it is subprocess.run itself: a person sees the failure."""
    if os.environ.get("GITHUB_ACTIONS") != "true":
        return subprocess.run(command, check=check, capture_output=capture_output, **options)
    if capture_output:
        options["stdout"] = subprocess.PIPE
    result = _once(command, not capture_output, options)
    name = failure(result.stderr) if result.returncode else None
    if name:
        _announce(name, command)
        time.sleep(pause)
        result = _once(command, not capture_output, options)
    if not capture_output:
        result.stderr = None
    elif options.get("text"):
        result.stderr = result.stderr.decode(errors="replace")
    if check:
        result.check_returncode()
    return result
