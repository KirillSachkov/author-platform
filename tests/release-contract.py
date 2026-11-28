"""Fail closed on malformed release inputs and replace unusable local TLS credentials."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import release, release_bundle


def add_bytes(archive, name, raw):
    member = tarfile.TarInfo(name)
    member.size = len(raw)
    archive.addfile(member, io.BytesIO(raw))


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

    def test_inspect_failure_cannot_establish_ownership(self):
        ref = "sample@sha256:" + "c" * 64
        with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 1, "", "daemon unavailable")):
            with self.assertRaisesRegex(SystemExit, "не подтвердил"):
                release_bundle.image_missing(ref)
        with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 1, "", "Error: No such image: " + ref)):
            self.assertTrue(release_bundle.image_missing(ref))

    def test_invalid_oci_metadata_is_rejected_at_the_archive_boundary(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "images.tar"
            for invalid in (None, [], {"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json",
                                      "manifests": [{"digest": 7}]}):
                with tarfile.open(path, "w") as archive:
                    add_bytes(archive, "oci-layout", b'{"imageLayoutVersion":"1.0.0"}')
                    index = tarfile.TarInfo("index.json")
                    if invalid is None:
                        index.type = tarfile.DIRTYPE
                        archive.addfile(index)
                    else:
                        raw = json.dumps(invalid).encode()
                        index.size = len(raw)
                        archive.addfile(index, io.BytesIO(raw))
                with self.assertRaises(SystemExit):
                    release_bundle.verify_archive(path, {"images": {}})

    def test_oci_layout_requires_supported_version_with_a_valid_index(self):
        digest = "sha256:" + "d" * 64
        ref = "docker.io/library/sample@" + digest
        manifest = {"images": {"api": ref}}
        index = {"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json",
                 "manifests": [{"mediaType": "application/vnd.oci.image.manifest.v1+json", "size": 100,
                                "digest": digest, "annotations": {"io.containerd.image.name": ref}}]}
        valid = b'{"imageLayoutVersion":"1.0.0"}'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "images.tar"
            for layout in (valid, b"", b"bad-json", b"[]", b"{}", b'{"imageLayoutVersion":"2.0.0"}'):
                with self.subTest(layout=layout):
                    with tarfile.open(path, "w") as archive:
                        add_bytes(archive, "index.json", json.dumps(index).encode())
                        add_bytes(archive, "oci-layout", layout)
                    if layout == valid:
                        release_bundle.verify_archive(path, manifest)
                    else:
                        with self.assertRaises(SystemExit):
                            release_bundle.verify_archive(path, manifest)

    def test_cleanup_requires_owned_digest_references_before_removing_any_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "imported-images.json"
            state = dict(snapshot=tmp + "/snapshot", project="project-a", daemon="one", password="test")
            images = ["app@sha256:" + "b" * 64]
            signature = release_bundle.ownership_signature(state, images)
            path.write_text(json.dumps(dict(images=images, signature=signature)))
            self.assertEqual(release_bundle.owned_images(state), images)
            with self.assertRaises(SystemExit):
                release_bundle.owned_images(dict(state, project="other"))
            for invalid in ({"latest": True}, dict(images=["latest"], signature=signature),
                            dict(images=images, signature="0"*64)):
                path.write_text(json.dumps(invalid))
                with self.assertRaises(SystemExit):
                    release_bundle.owned_images(state)

    def test_export_requires_a_complete_history(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryFile() as lock:
            clone = Path(tmp) / "checkout"
            subprocess.run(["git", "clone", "--quiet", "--depth", "1", Path(__file__).resolve().parents[1].as_uri(), clone],
                           check=True)
            with self.assertRaisesRegex(SystemExit, "--unshallow"):
                release_bundle.export_bundle(Path(tmp) / "bundle", {}, clone, lock)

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
