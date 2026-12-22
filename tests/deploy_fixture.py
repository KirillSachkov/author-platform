"""Fake GitHub for the deployment checks. It answers from files in $WORLD and rejects unexpected questions."""
import os
import sys

REGISTRY = "registry:3.1.0@sha256:8a7c1aae9db5028cbc1cfe83e5969d270a50e8bc0b72eef3cc5657542ec383c9"

FAKE_GH = """#!{python}
import hashlib, json, os, shutil, sys
from pathlib import Path
world, args = Path(os.environ["WORLD"]), sys.argv[1:]
value = lambda flag: args[args.index(flag) + 1]
assert value("--repo") == "KirillSachkov/author-platform"
if args[:2] == ["run", "list"]:
    assert (value("--workflow"), value("--event"), value("--branch")) == ("harness.yml", "push", "main")
    print((world / "runs.json").read_text())
elif args[:2] == ["run", "download"]:
    source = world / "artifacts" / value("--name")
    if not source.is_dir():
        sys.exit("no artifact matches any of the names or patterns provided")
    shutil.copytree(source, value("--dir"), dirs_exist_ok=True)
elif args[:2] == ["attestation", "verify"]:
    digest = hashlib.sha256(Path(args[2]).read_bytes()).hexdigest()
    signed = json.loads((world / "attested.json").read_text())
    assert value("--signer-workflow") == "KirillSachkov/author-platform/.github/workflows/harness.yml"
    assert value("--source-ref") == "refs/heads/main" and "--deny-self-hosted-runners" in args
    if signed.get(digest) != value("--source-digest"):
        sys.exit("Error: no attestations found")
else:
    sys.exit("unexpected gh " + " ".join(args))
"""

# Passes every call to the real Docker, except one prepared fault from $WORLD/fault.
FAULTY_DOCKER = """#!{python}
import os, signal, sys
from pathlib import Path
args, world = sys.argv[1:], Path(os.environ["WORLD"])
fault = world / "fault"
kind = fault.read_text() if fault.exists() else ""
if kind == "rehearsal passes" and "pg_dump" in args:
    fault.write_text("disk full")
elif kind == "disk full" and "pg_dump" in args:
    fault.unlink()
    os.write(1, b"PGDMP cut in the middle")
    sys.exit("write failed: No space left on device")
elif kind == "power loss" and any("RENAME TO" in part for part in args):
    # Only the first statement reaches PostgreSQL, then the host script dies.
    fault.unlink()
    first = args[:args.index("-c") + 2]
    os.spawnvp(os.P_WAIT, os.environ["REAL_DOCKER"], ["docker", *first])
    os.kill(int((world.parent / "server/releases/lock").read_text()), signal.SIGKILL)
    sys.exit(1)
os.execv(os.environ["REAL_DOCKER"], ["docker", *args])
"""


def install(directory, **commands):
    """Put fake commands in front of PATH."""
    directory.mkdir()
    for name, text in commands.items():
        (directory / name).write_text(text.replace("{python}", sys.executable))
        (directory / name).chmod(0o755)
    return str(directory) + os.pathsep + os.environ["PATH"]
