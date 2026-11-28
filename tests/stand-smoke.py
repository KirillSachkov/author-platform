"""Exercise the same site and API used by a visitor."""
import argparse
import json
from pathlib import Path
import subprocess
from urllib.request import urlopen

def read(path):
    with urlopen(url + path, timeout=10) as response:
        return response.read().decode()

status = json.loads(subprocess.check_output(["./stand", "status"]))
assert status["health"] == "ready" and status["owned"], status
revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
assert revision == status["revision"]
url = status["url"]
page = read("/")
sample = json.loads(read("/api/v1/stand"))
assert sample == {"version": 1, "revision": revision, "sample": "Пробный урок"}
assert revision in page and sample["sample"] in page
assert set(status["services"]) == {"postgres", "api", "web", "telegram", "worker", "mailpit"}
assert all(item == "healthy" for item in status["services"].values())
print(json.dumps(sample, ensure_ascii=False))

parser = argparse.ArgumentParser()
parser.add_argument("--evidence", type=Path)
directory = parser.parse_args().evidence
if directory:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "home.html").write_text(page)
    (directory / "api.json").write_text(json.dumps(sample, ensure_ascii=False, indent=2))
    safe_status = {key: status[key] for key in ("revision", "owned", "health", "services")}
    (directory / "status.json").write_text(json.dumps(safe_status, indent=2))
