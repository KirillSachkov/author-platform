"""Run the immutable, owner-accepted web build against the same synthetic API."""
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.request import urlopen


@contextmanager
def accepted_web(project):
    sha = json.loads(Path("tests/design/accepted-layouts.json").read_text())["revision"]
    image = project + "-design-" + sha[:12]
    with tempfile.TemporaryDirectory() as source:
        # git archive reads the pinned commit, including its Dockerfile and lockfile.
        with tempfile.TemporaryFile() as archive:
            subprocess.run(["git", "archive", sha], stdout=archive, check=True)
            archive.seek(0)
            subprocess.run(["tar", "-xf", "-", "-C", source], stdin=archive, check=True)
        subprocess.run(["docker", "build", "--target", "application", "-t", image, source], check=True)
    try:
        container = subprocess.check_output([
            "docker", "run", "--rm", "-d", "--network", project + "_default",
            "-p", "127.0.0.1::8080", "-e", "API_URL=http://api:8080", "-e", "REVISION=" + sha,
            "-e", "BUYER_OFFER_TERMS_URL", "-e", "BUYER_SUPPORT_URL", "-e", "PLATFORM_VERIFICATION=local",
            image, "node", "dist/apps/web/web.js",
        ], text=True).strip()
        try:
            address = subprocess.check_output(["docker", "port", container, "8080/tcp"], text=True).strip()
            url = "http://" + address
            for _ in range(60):
                try:
                    with urlopen(url + "/health", timeout=2) as reply:
                        if reply.status == 200:
                            break
                except OSError:
                    pass
                time.sleep(.5)
            else:
                raise RuntimeError("The accepted design server did not start")
            yield url, container
        finally:
            subprocess.run(["docker", "stop", container], check=True)
    finally:
        subprocess.run(["docker", "image", "rm", image], check=True)
