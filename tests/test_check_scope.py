"""Documents take the short route, risky infrastructure adds the heavy checks."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCOPE = Path(__file__).resolve().parents[1] / "tools/checks/scope.py"


def route(run):
    return dict(line.split("=") for line in run.stdout.split())


class ScopeTest(unittest.TestCase):
    def scope(self, change):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def git(*args):
                return subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", *args],
                                      cwd=root, check=True, capture_output=True, text=True).stdout.strip()

            def write(path, text="text\n"):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text(text)

            git("init", "-q")
            write("apps/web/page.ts", "export const page = 1;\n" * 20)
            write("docs/a.md")
            git("add", ".")
            git("commit", "-qm", "base")
            base = git("rev-parse", "HEAD")
            change(root, write)
            git("add", "-A")
            git("commit", "-qm", "change", "--allow-empty")
            return route(subprocess.run([sys.executable, SCOPE, base], cwd=root, check=True,
                                        capture_output=True, text=True))

    def files(self, *paths):
        return self.scope(lambda _, write: [write(path, "new\n") for path in paths])

    def test_documents(self):
        for path in ("docs/a.md", "docs/design/Макет.md", "README.md", ".agents/skills/pr/SKILL.md"):
            with self.subTest(path):
                self.assertEqual(self.files(path), {"documents": "true", "heavy": "false", "deploy": "false"})

    def test_application_takes_the_ordinary_route(self):
        for path in ("apps/web/assets/buyer.css", "docs/design/feature-checks/70.json", "packages/contracts/README.md",
                     "apps/server/modules/commerce/index.ts", "tests/commerce-stand.py", "tools/checks/boundaries.mjs"):
            with self.subTest(path):
                self.assertEqual(self.files("docs/a.md", path), {"documents": "false", "heavy": "false", "deploy": "false"})

    def test_infrastructure_adds_heavy_checks(self):
        for path in ("stand", "compose.yaml", "compose.release.yaml", "Dockerfile", "package-lock.json", ".node-version",
                     ".github/workflows/harness.yml", "tools/backup.py", "tools/scenarios/runtime.mjs",
                     "apps/server/modules/access/migrations/200-new.sql", "apps/server/modules/transfer/index.ts",
                     "apps/telegram/bot.ts", "packages/contracts/telegram.ts", "packages/runtime/telegram-relay.ts",
                     "packages/contracts/transfer.ts", "apps/server/transfer.ts", "apps/server/worker.ts",
                     "apps/server/modules/access/adapters/transfer.ts",
                     "apps/server/modules/materials/adapters/objects.ts", "tests/author_evidence.py", "tests/backup-stand.py", "tests/stand-lifecycle.py", "tests/release_drafts.py",
                     "tests/deploy-stand.py", "tests/deploy_fixture.py", "tests/publish-image.py", "tools/deploy_server.py"):
            with self.subTest(path):
                route = self.files("apps/web/page.ts", path)
                self.assertEqual((route["documents"], route["heavy"]), ("false", "true"))

    def test_the_installer_adds_its_rehearsal(self):
        for paths, deploy in ((("Dockerfile", "compose.yaml", "stand", ".github/workflows/harness.yml", "tools/deploy_server.py", "tools/migrate.sh",
                                "tools/release_bundle.py", "tests/deploy_fixture.py", "tests/publish-image.py"), "true"),
                              (("package-lock.json", "apps/server/worker.ts", "apps/telegram/bot.ts", "tools/backup.py", "tests/stand-lifecycle.py",
                                "apps/server/modules/access/migrations/200-new.sql"), "false")):
            for path in paths:
                with self.subTest(path):
                    route = self.files(path)
                    self.assertEqual((route["heavy"], route["deploy"]), ("true", deploy))

    def test_removed_infrastructure_is_still_heavy(self):
        def move(root, _):
            (root / "tools").mkdir()
            (root / "apps/web/page.ts").rename(root / "tools/page.ts")
        self.assertEqual(self.scope(move)["heavy"], "true")

    def test_code_moved_into_documents(self):
        moved = self.scope(lambda root, _: (root / "apps/web/page.ts").rename(root / "docs/page.md"))
        self.assertEqual(moved["documents"], "false")

    def test_main_and_an_empty_change_are_checked_in_full(self):
        full = {"documents": "false", "heavy": "true", "deploy": "true"}
        self.assertEqual(self.scope(lambda *_: None), full)
        self.assertEqual(route(subprocess.run([sys.executable, SCOPE, ""], check=True, capture_output=True, text=True)), full)


if __name__ == "__main__":
    unittest.main()
