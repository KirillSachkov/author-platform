"""Exercise the same site and API used by a visitor."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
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
assert "Получить код" in page and "Войти через Telegram" in page
assert set(status["services"]) == {"postgres", "api", "web", "telegram", "worker", "mailpit"}
assert all(item == "healthy" for item in status["services"].values())
print(json.dumps(sample, ensure_ascii=False))
# The application changes rows, never the schema, roles or files of the database server.
rights = subprocess.check_output(["docker", "exec", status["project"] + "-api-1", "node", "-e", """
const { Client } = require("pg"), db = new Client();
db.connect().then(() => db.query(`SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls AS elevated,
  has_schema_privilege('public','CREATE') OR has_schema_privilege('identity','CREATE') AS creates,
  has_table_privilege('platform_migrations','INSERT') AS migrates,
  has_table_privilege('identity.session','DELETE') AS works
  FROM pg_roles WHERE rolname=current_user`)).then(({ rows }) => { console.log(JSON.stringify(rows[0])); return db.end(); });
"""], text=True)
assert json.loads(rights) == {"elevated": False, "creates": False, "migrates": False, "works": True}, rights

parser = argparse.ArgumentParser()
parser.add_argument("--evidence", type=Path)
parser.add_argument("--browser", help="Headless Chrome executable for the full CI stand")
options = parser.parse_args()
directory = options.evidence
if directory:
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "home.html").write_text(page)
    (directory / "api.json").write_text(json.dumps(sample, ensure_ascii=False, indent=2))
    safe_status = {key: status[key] for key in ("revision", "owned", "health", "services")}
    (directory / "status.json").write_text(json.dumps(safe_status, indent=2))

if options.browser:
    assert directory, "Browser evidence requires an output directory"
    repeated = json.loads(subprocess.check_output(["./stand", "up"]))
    assert repeated["owned"] and repeated["health"] == "ready"
    for field in ("revision", "project", "url", "worktree", "owner"):
        assert repeated[field] == status[field], field
    with TemporaryDirectory() as profile:
        chrome = [options.browser, "--headless", "--no-sandbox", "--disable-dev-shm-usage",
                  "--user-data-dir=" + profile, "--window-size=1280,800"]
        document = subprocess.check_output([*chrome, "--dump-dom", url], text=True)
        assert ">Вход</h1>" in document and "Получить код" in document
        screenshot = directory.resolve() / "browser-home.png"
        subprocess.run([*chrome, "--screenshot=" + str(screenshot), url], check=True)
        assert screenshot.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
