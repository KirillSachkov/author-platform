"""The short CI route opens for documents only."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCOPE = Path(__file__).resolve().parents[1] / "tools/checks/scope.py"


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
            return subprocess.run([sys.executable, SCOPE, base], cwd=root, check=True,
                                  capture_output=True, text=True).stdout.strip()

    def test_documents(self):
        for path in ("docs/a.md", "docs/design/Макет.md", "README.md", ".agents/skills/pr/SKILL.md"):
            with self.subTest(path):
                self.assertEqual(self.scope(lambda _, write: write(path, "new\n")), "documents=true")

    def test_everything_else_is_checked_in_full(self):
        for path in ("apps/web/assets/buyer.css", "docs/design/feature-checks/70.json", "docs/design/author-operations.json",
                     "packages/contracts/README.md", ".github/workflows/harness.yml", "stand"):
            with self.subTest(path):
                def change(_, write):
                    write("docs/a.md", "new\n")
                    write(path, "new\n")
                self.assertEqual(self.scope(change), "documents=false")

    def test_code_moved_into_documents(self):
        self.assertEqual(self.scope(lambda root, _: (root / "apps/web/page.ts").rename(root / "docs/page.md")),
                         "documents=false")

    def test_no_change_and_no_base(self):
        self.assertEqual(self.scope(lambda *_: None), "documents=false")
        run = subprocess.run([sys.executable, SCOPE, ""], check=True, capture_output=True, text=True)
        self.assertEqual(run.stdout.strip(), "documents=false")


if __name__ == "__main__":
    unittest.main()
