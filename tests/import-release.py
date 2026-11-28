"""Verify a CI transfer on a separate Docker daemon with none of the release images."""
import argparse
import json
from pathlib import Path
import ssl
import subprocess
import sys
from urllib.request import urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.release import validate_manifest
from tools.release_bundle import image_missing

parser = argparse.ArgumentParser()
parser.add_argument("bundle", type=Path)
parser.add_argument("report", type=Path)
args = parser.parse_args()
report = json.loads(args.report.read_text())
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
assert report["result"] == "passed" and report["revision"] == revision
images = validate_manifest(dict(revision=report["revision"], images=report["images"]), revision)["images"]
for ref in set(images.values()):
    assert image_missing(ref), ref
try:
    raw = subprocess.check_output(["./stand", "up", "--release", "--bundle", args.bundle, "--bundle-id", report["bundleId"]])
    status = json.loads(raw)
    assert status["health"] == "ready" and status["manifest"] == dict(revision=revision, images=images)
    tls = ssl.create_default_context(cafile=status["certificate"])
    with urlopen(status["url"] + "/api/v1/stand", context=tls, timeout=5) as response:
        assert json.load(response) == dict(version=1, revision=revision, sample="Пробный урок")
    print(json.dumps(dict(revision=revision, bundleId=report["bundleId"], previouslyPresent=0,
                          services=status["services"], https="verified"), ensure_ascii=False))
finally:
    subprocess.run(["./stand", "clean"], check=True)
