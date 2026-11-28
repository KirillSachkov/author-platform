"""Fail closed on malformed release inputs and replace unusable local TLS credentials."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import release


class ReleaseContract(unittest.TestCase):
    def test_manifest_requires_exact_services_and_digests(self):
        ref = "sample@sha256:" + "d" * 64
        sha = "a" * 40
        images = dict.fromkeys(["api", "web", "ingress", "telegram", "worker", "migrate", "postgres", "mailpit"], ref)
        valid = dict(revision=sha, images=images)
        self.assertEqual(release.validate_manifest(valid, sha), valid)
        for invalid in ([], dict(valid, revision="b"*40), dict(valid, images={}), dict(valid, images=dict(images, extra=ref)),
                        dict(valid, images=dict(images, api="latest")), dict(valid, images=dict(images, web=[]))):
            with self.subTest(invalid=invalid), self.assertRaises(SystemExit):
                release.validate_manifest(invalid, sha)

    def test_renewal_preserves_valid_pair_and_repairs_key_and_expiry(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryFile() as lock:
            path = Path(tmp)
            release.configure_tls(path, lock)
            original = (path / "cert.pem").read_bytes()
            release.configure_tls(path, lock)
            self.assertEqual(original, (path / "cert.pem").read_bytes())
            (path / "key.pem").write_text("broken")
            release.configure_tls(path, lock)
            self.assertTrue(release.tls_current(path))
            subprocess.run(["openssl", "req", "-new", "-x509", "-key", path / "key.pem", "-days", "1",
                            "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
                            "-out", path / "cert.pem"], check=True)
            self.assertFalse(release.tls_current(path))
            release.configure_tls(path, lock)
            self.assertTrue(release.tls_current(path))


if __name__ == "__main__":
    unittest.main()
