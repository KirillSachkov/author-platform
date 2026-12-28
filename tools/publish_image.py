"""Publish the application image of a checked bundle under its own digest. Runs in CI on main.

Nothing is built here: the bundle holds the image that the release jobs have started and checked.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import docker_retry  # noqa: E402
from tools.release import correct_revision_label  # noqa: E402
from tools.release_bundle import inspect_bundle  # noqa: E402


def publish(bundle, report, image, output):
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if report.get("result") != "passed" or report.get("revision") != revision:
        raise SystemExit("Отчёт о проверке относится к другой ревизии или к неудачному прогону")
    images = inspect_bundle(bundle, report["bundleId"], revision)["images"]
    if images != report["images"]:
        raise SystemExit("Комплект и отчёт описывают разные образы")
    applications = {images[service] for service in ("api", "web", "worker", "telegram", "ingress")}
    if len(applications) != 1:
        raise SystemExit("Сервисы приложения должны работать из одного образа")
    source, = applications
    digest, target = source.split("@")[1], f"{image}:{revision}"
    subprocess.run(["docker", "image", "load", "-i", bundle / "images.tar"], check=True, stdout=sys.stderr)
    config = json.loads(subprocess.check_output(["docker", "image", "inspect", source]))[0]["Config"]
    if not correct_revision_label("api", config, revision):
        raise SystemExit("Образ собран из другой ревизии")
    subprocess.run(["docker", "image", "tag", source, target], check=True)
    docker_retry.run(["docker", "image", "push", "--quiet", target], check=True, stdout=sys.stderr)
    # The registry must return the same bytes: production installs by this digest.
    manifest = docker_retry.run(["docker", "buildx", "imagetools", "inspect", "--raw", target], check=True, stdout=subprocess.PIPE).stdout
    if "sha256:" + hashlib.sha256(manifest).hexdigest() != digest:
        raise SystemExit("Реестр сохранил образ под другим digest")
    output.mkdir(parents=True, exist_ok=True)
    (output / "manifest.json").write_bytes(manifest)
    return digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("bundle", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("image", help="имя образа в реестре без тега")
    parser.add_argument("output", type=Path, help="каталог для манифеста опубликованного образа")
    args = parser.parse_args()
    print("digest=" + publish(args.bundle, json.loads(args.report.read_text()), args.image, args.output))
