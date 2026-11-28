"""Prepare and verify the immutable images for a controlled stand release."""
import json
import os
from pathlib import Path
import re
import subprocess
import ssl
import tempfile


APPLICATION_SERVICES = {"api", "web", "ingress", "worker", "telegram"}
SERVICES = APPLICATION_SERVICES | {"mailpit", "postgres", "migrate"}
IMAGE_REF = re.compile(r"[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[A-Za-z0-9_.-]+)?@sha256:[a-f0-9]{64}")


def validate_manifest(value, revision):
    if (not isinstance(value, dict) or set(value) != {"revision", "images"} or value["revision"] != revision
            or not isinstance(value["images"], dict) or set(value["images"]) != SERVICES
            or any(not isinstance(ref, str) or not IMAGE_REF.fullmatch(ref) for ref in value["images"].values())):
        raise SystemExit("Некорректный манифест ревизии и OCI digest")
    return value


def tls_current(directory):
    cert, key = directory / "cert.pem", directory / "key.pem"
    try:
        ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER).load_cert_chain(cert, key)
    except (OSError, ssl.SSLError):
        return False
    if subprocess.run(["openssl", "verify", "-CAfile", cert, "-verify_ip", "127.0.0.1", cert],
                      capture_output=True).returncode:
        return False
    return subprocess.run(["openssl", "x509", "-in", cert, "-checkend", "86400", "-noout"],
                          capture_output=True).returncode == 0


def configure_tls(directory, lock):
    if tls_current(directory):
        return
    directory.mkdir(mode=0o700, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as temp:
        cert, key = Path(temp) / "cert.pem", Path(temp) / "key.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-days", "365", "-subj", "/CN=localhost",
                        "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost", "-keyout", key, "-out", cert],
                       check=True, pass_fds=(lock.fileno(),), stderr=subprocess.PIPE)
        key.replace(directory / "key.pem")
        cert.replace(directory / "cert.pem")


def prepare(state, compose, lock, save, bundle=None, imported=None):
    snapshot = Path(state["snapshot"])
    configure_tls(snapshot.parent / "tls", lock)
    manifest_path = snapshot / "release-manifest.json"
    if bundle:
        from tools.release_bundle import load_images
        load_images(bundle, imported, state, lock, save)
        save(manifest_path, imported)
        return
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
        images[service] = image
    save(manifest_path, validate_manifest(dict(revision=state["revision"], images=images), state["revision"]))


def compose_arguments(state, preparing):
    snapshot = Path(state["snapshot"])
    args = ["-f", "compose.release.yaml"]
    path = snapshot / "release-manifest.json"
    if path.exists() and not preparing:
        manifest = validate_manifest(json.loads(path.read_text()), state["revision"])
        override = snapshot / "release-images.json"
        # Only the controller lock holder reads or recreates this generated Compose file.
        override.write_text(json.dumps({"services": {
            service: {"image": image, **({"pull_policy": "never"} if state.get("transferred") else {})} for service, image in manifest["images"].items()}}))
        args.extend(["-f", str(override)])
    return args, dict(RELEASE_UID=str(os.getuid()), RELEASE_GID=str(os.getgid()),
                      RELEASE_TLS=str(snapshot.parent / "tls"))


def correct_revision_label(service, config, revision):
    return service not in APPLICATION_SERVICES or (config.get("Labels") or {}).get("org.opencontainers.image.revision") == revision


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
        if not correct_revision_label(service, actual["Config"], manifest["revision"]):
            return False
    return True
