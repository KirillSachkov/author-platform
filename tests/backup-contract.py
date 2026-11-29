"""Monitor exits nonzero when either half of a recovery point is unusable."""
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

class Monitor(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.files = {}
        for name in ("database.dump", "objects.tar"):
            data = name.encode()
            (self.directory / name).write_bytes(data)
            self.files[name] = hashlib.sha256(data).hexdigest()

    def check(self, age=0):
        now = datetime.datetime.now(datetime.timezone.utc)
        manifest = dict(format=1, revision="a"*40, files=self.files,
                        created=(now-datetime.timedelta(hours=age)).isoformat())
        (self.directory / "backup.json").write_text(json.dumps(manifest))
        return subprocess.run(["python3", "tools/backup.py", str(self.directory)],
                              capture_output=True, text=True)

    def test_monitor(self):
        self.assertEqual(self.check().returncode, 0)
        self.assertNotEqual(self.check(25).returncode, 0)
        (self.directory / "objects.tar").write_bytes(b"truncated")
        self.assertNotEqual(self.check().returncode, 0)

if __name__ == "__main__":
    unittest.main()
