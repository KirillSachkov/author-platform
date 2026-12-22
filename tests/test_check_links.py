import tempfile
import unittest
from pathlib import Path

from tools.checks.links import broken


class Links(unittest.TestCase):
    def check(self, text):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "a.md").write_text(text)
            (root / "b.md").write_text("# Как менять\n\n## Шаг `run`, затем\n\n## Как менять\n")
            return list(broken(root, ["a.md"]))

    def test_accept_existing_files_and_headings(self):
        self.assertEqual(self.check("# Свой\n[1](b.md) [2](b.md#как-менять) [3](b.md#шаг-run-затем) "
                                    "[4](b.md#как-менять-1) [5](#свой) [6](https://example.test/x.md)"), [])

    def test_report_a_missing_file_and_a_missing_heading(self):
        self.assertEqual(self.check("[1](c.md \"Подсказка\") [2](<b.md#другое>)"),
                         ["a.md: нет файла c.md", "a.md: нет раздела b.md#другое"])

    def test_ignore_examples_in_code(self):
        self.assertEqual(self.check("`[1](c.md)`\n```\n[2](c.md)\n```\n"), [])


if __name__ == "__main__":
    unittest.main()
