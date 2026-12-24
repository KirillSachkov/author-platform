"""The export refuses doubtful input instead of leaving somebody out."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from transfer_roster import group, identifiers, refusals, roster, save  # noqa: E402


class Roster(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "list.txt"

    def write(self, text):
        self.file.write_text(text)
        return self.file

    def test_incomplete_group_is_refused(self):
        with self.assertRaises(SystemExit):
            group("community", "-1001", [(11, False, False)], 2)

    def test_bots_and_deleted_accounts_are_left_out(self):
        people = [(12, False, False), (11, False, False), (13, True, False), (14, False, True)]
        self.assertEqual(group("course", "-1001", people, 4)["members"], ["11", "12"])

    def test_lists_accept_numbers_only(self):
        self.assertEqual(identifiers(self.write("12\n11 # Tribute\n\n12\n")), ["11", "12"])
        self.assertEqual(refusals(self.write("15 refund\n")), [dict(telegram="15", reason="refund")])
        for text in ("@name\n", "011\n"):
            with self.assertRaises(SystemExit):
                identifiers(self.write(text))
        with self.assertRaises(SystemExit):
            refusals(self.write("15\n"))

    def test_day_of_the_move_is_utc_and_file_is_private(self):
        now = datetime(2026, 1, 10, 15, tzinfo=timezone(timedelta(hours=3)))
        value = roster([], [], [], 1, now)
        self.assertEqual(value["cutover"], "2026-01-10T12:00:00.000Z")
        save(self.file, value)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(FileExistsError):
            save(self.file, value)


if __name__ == "__main__":
    unittest.main()
