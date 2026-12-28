"""Publish a checked bundle to a disposable registry. Pull requests prove the publication without any access."""
import argparse
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from deploy_fixture import REGISTRY

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import docker_retry  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("bundle", type=Path)
parser.add_argument("report", type=Path)
args = parser.parse_args()
name = "ap-publish-" + secrets.token_hex(6)
report = json.loads(args.report.read_text())
publish = [sys.executable, "tools/publish_image.py", args.bundle]
with tempfile.TemporaryDirectory() as directory:
    output = Path(directory)
    docker_retry.run(["docker", "run", "-d", "--name", name, "-p", "127.0.0.1::5000", REGISTRY], check=True, stdout=subprocess.DEVNULL)
    try:
        address = subprocess.check_output(["docker", "port", name, "5000"], text=True).splitlines()[0]
        deadline = time.monotonic() + 30
        while True:
            try:
                urlopen(f"http://{address}/v2/", timeout=2).close()
                break
            except OSError:
                assert time.monotonic() < deadline, "Реестр не запустился"
                time.sleep(0.5)
        image = address + "/author-platform"
        for change in (dict(result="failed"), dict(revision="0" * 40), dict(bundleId="0" * 64)):
            (output / "wrong.json").write_text(json.dumps(dict(report, **change)))
            assert subprocess.run([*publish, output / "wrong.json", image, output / "wrong"], capture_output=True).returncode, change
        reply = subprocess.check_output([*publish, args.report, image, output / "image"], text=True).strip()
        digest = report["images"]["api"].split("@")[1]
        assert reply == "digest=" + digest, reply
        manifest = (output / "image/manifest.json").read_bytes()
        assert "sha256:" + hashlib.sha256(manifest).hexdigest() == digest
        # An installation knows only the registry and the digest.
        reference = f"{image}@{digest}"
        subprocess.run(["docker", "image", "rm", f"{image}:{report['revision']}"], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["docker", "pull", "--quiet", reference], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["docker", "image", "rm", reference], check=True, stdout=subprocess.DEVNULL)
        print(json.dumps(dict(revision=report["revision"], digest=digest, registry="disposable")))
    finally:
        subprocess.run(["docker", "rm", "-fv", name], check=True, stdout=subprocess.DEVNULL)
