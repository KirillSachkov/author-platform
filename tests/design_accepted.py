"""Run the immutable, owner-accepted web build against the same synthetic API."""
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.request import urlopen


@contextmanager
def accepted_web(project, *, catalogue=False):
    layouts = json.loads(Path("tests/design/accepted-layouts.json").read_text())
    sha = (layouts["catalogue"] if catalogue else layouts)["revision"]
    # Both references may pin the same commit; each keeps its own image.
    image = project + "-design-" + ("catalogue-" if catalogue else "") + sha[:12]
    with tempfile.TemporaryDirectory() as source:
        # git archive reads the pinned commit, including its Dockerfile and lockfile.
        with tempfile.TemporaryFile() as archive:
            subprocess.run(["git", "archive", sha], stdout=archive, check=True)
            archive.seek(0)
            subprocess.run(["tar", "-xpf", "-", "-C", source], stdin=archive, check=True)
        subprocess.run(["docker", "build", "--target", "application", "-t", image, source], check=True)
    try:
        container = subprocess.check_output([
            "docker", "run", "-d", "--network", project + "_default",
            "-p", "127.0.0.1::8080", "-e", "API_URL=http://api:8080", "-e", "REVISION=" + sha,
            "-e", "BUYER_OFFER_TERMS_URL", "-e", "BUYER_SUPPORT_URL", "-e", "PLATFORM_VERIFICATION=local",
            image, "node", "dist/apps/web/web.js",
        ], text=True).strip()
        try:
            for _ in range(60):
                running = subprocess.check_output(["docker", "inspect", "--format", "{{.State.Status}}", container], text=True).strip()
                if running == "exited":
                    subprocess.run(["docker", "logs", "--tail", "20", container])
                    raise RuntimeError("The accepted design server exited")
                port = subprocess.run(["docker", "port", container, "8080/tcp"], capture_output=True, text=True)
                if port.returncode == 0:
                    url = "http://" + port.stdout.strip()
                    try:
                        # /health requires a matching API revision. This web intentionally uses the candidate API.
                        with urlopen(url + "/cabinet.css", timeout=2) as reply:
                            if reply.status == 200:
                                break
                    except OSError:
                        pass
                time.sleep(.5)
            else:
                raise RuntimeError("The accepted design server did not start")
            yield url, container
        finally:
            subprocess.run(["docker", "rm", "-f", container], check=True)
    finally:
        subprocess.run(["docker", "image", "rm", image], check=True)
