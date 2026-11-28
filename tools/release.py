"""Prepare and verify the immutable images for a controlled stand release."""
import json
import os
from pathlib import Path
import re
import subprocess


def configure_tls(directory, lock):
    if (directory / "cert.pem").exists() and (directory / "key.pem").exists():
        return
    directory.mkdir(mode=0o700, exist_ok=True)
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-days", "365", "-subj", "/CN=localhost",
                    "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost",
                    "-keyout", directory / "key.pem", "-out", directory / "cert.pem"],
                   check=True, pass_fds=(lock.fileno(),), stderr=subprocess.PIPE)


def prepare(state, compose, lock, save):
    snapshot = Path(state["snapshot"])
    configure_tls(snapshot.parent / "tls", lock)
    manifest_path = snapshot / "release-manifest.json"
    if manifest_path.is_file():
        return
    compose(state, "build", "api", "telegram", lock=lock, preparing=True)
    config = json.loads(compose(state, "config", "--format", "json", capture=True, preparing=True))
    images = {}
    for service, spec in config["services"].items():
        image = spec["image"]
        if "@" not in image:
            digests = json.loads(subprocess.check_output(
                ["docker", "image", "inspect", "--format", "{{json .RepoDigests}}", image]))
            repository = image.removesuffix(":latest")
            image = next((item for item in (digests or []) if item.startswith(repository + "@")), "")
        if not re.fullmatch(r"[^@]+@sha256:[a-f0-9]{64}", image):
            raise SystemExit(f"Для {service} нужен неизменяемый OCI digest (Docker containerd image store)")
        images[service] = image
    save(manifest_path, dict(revision=state["revision"], images=images))


def compose_arguments(state, preparing):
    snapshot = Path(state["snapshot"])
    args = ["-f", "compose.release.yaml"]
    path = snapshot / "release-manifest.json"
    if path.exists() and not preparing:
        manifest = json.loads(path.read_text())
        if manifest["revision"] != state["revision"]:
            raise SystemExit("Ревизия манифеста отличается от снимка")
        override = snapshot / "release-images.json"
        # Only the controller lock holder reads or recreates this generated Compose file.
        override.write_text(json.dumps({"services": {
            service: {"image": image} for service, image in manifest["images"].items()}}))
        args.extend(["-f", str(override)])
    return args, dict(RELEASE_UID=str(os.getuid()), RELEASE_GID=str(os.getgid()),
                      RELEASE_TLS=str(snapshot.parent / "tls"))


def matches_images(items, manifest):
    if {item["Service"] for item in items} != set(manifest["images"]):
        return False
    for item in items:
        service = item["Service"]
        image = manifest["images"][service]
        actual = json.loads(subprocess.check_output(["docker", "inspect", item["ID"]]))[0]
        if actual["Config"]["Image"] != image:
            return False
        expected = subprocess.check_output(["docker", "image", "inspect", "--format", "{{.Id}}", image], text=True).strip()
        if actual["Image"] != expected:
            return False
        if service in ("api", "web", "ingress", "worker", "telegram"):
            if actual["Config"]["Labels"].get("org.opencontainers.image.revision") != manifest["revision"]:
                return False
    return True
