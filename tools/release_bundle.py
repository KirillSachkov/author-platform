"""Transfer an exact Git revision and OCI images without Docker credentials or runtime state."""
import copy
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

from tools.release import APPLICATION_SERVICES, validate_manifest


def checksum(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def canonical(ref):
    # OCI distribution names contain no tag: the digest selects the exact manifest.
    repository, digest = ref.split("@")
    repository = re.sub(r":[^/:]+$", "", repository)
    if "/" not in repository:
        repository = "docker.io/library/" + repository
    return repository + "@" + digest


def transport_index(index, manifest):
    descriptors = {entry["digest"]: entry for entry in index["manifests"]}
    refs = sorted({canonical(ref) for ref in manifest["images"].values()})
    if set(descriptors) != {ref.split("@")[1] for ref in refs}:
        raise SystemExit("Состав OCI-архива отличается от манифеста")
    entries = []
    for ref in refs:
        entry = copy.deepcopy(descriptors[ref.split("@")[1]])
        entry["annotations"] = {"io.containerd.image.name": ref}
        entries.append(entry)
    return dict(schemaVersion=2, mediaType="application/vnd.oci.image.index.v1+json", manifests=entries)


def platform():
    return subprocess.check_output(["docker", "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"], text=True).strip()


def export_bundle(destination, manifest, root, lock):
    if destination.exists():
        raise SystemExit("Выбери новый каталог для комплекта")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as directory:
        bundle = Path(directory) / "bundle"
        bundle.mkdir()
        subprocess.run(["git", "bundle", "create", bundle / "source.bundle", "HEAD"], cwd=root, check=True)
        refs = sorted(set(manifest["images"].values()))
        # Docker save of digest references omits their repository names. Bind those names
        # to the exact original index digests so Docker load restores pull-free references.
        with subprocess.Popen(["docker", "image", "save", *refs], stdout=subprocess.PIPE,
                              pass_fds=(lock.fileno(),)) as exporting:
            with tarfile.open(fileobj=exporting.stdout, mode="r|", bufsize=1024*1024) as source, \
                    tarfile.open(bundle / "images.tar", mode="w") as target:
                for member in source:
                    if member.name == "manifest.json":
                        continue  # Containerd imports the OCI index, without mutable legacy tags.
                    stream = source.extractfile(member) if member.isfile() else None
                    if member.name == "index.json":
                        data = json.dumps(transport_index(json.load(stream), manifest)).encode()
                        stream = io.BytesIO(data)
                        member.size = len(data)
                    target.addfile(member, stream)
            if exporting.wait():
                raise SystemExit("Docker не выгрузил все образы")
        metadata = dict(manifest=manifest, platform=platform(), imagesSha256=checksum(bundle / "images.tar"),
                        sourceSha256=checksum(bundle / "source.bundle"))
        (bundle / "release.json").write_text(json.dumps(metadata, indent=2, sort_keys=True))
        bundle.rename(destination)
    return dict(revision=manifest["revision"], bundleId=checksum(destination / "release.json"))


def inspect_bundle(path, bundle_id, revision):
    if not bundle_id or checksum(path / "release.json") != bundle_id:
        raise SystemExit("Контрольная сумма описания комплекта отличается")
    data = json.loads((path / "release.json").read_text())
    if not isinstance(data, dict) or set(data) != {"manifest", "platform", "imagesSha256", "sourceSha256"}:
        raise SystemExit("Некорректный комплект выпуска")
    validate_manifest(data["manifest"], revision)
    if data["platform"] != platform():
        raise SystemExit("Платформа Docker daemon отличается от проверенного комплекта")
    for file, field in (("images.tar", "imagesSha256"), ("source.bundle", "sourceSha256")):
        if checksum(path / file) != data[field]:
            raise SystemExit("Контрольная сумма файла комплекта отличается: " + file)
    heads = subprocess.check_output(["git", "bundle", "list-heads", path / "source.bundle", "HEAD"], text=True)
    if heads.strip() != revision + " HEAD":
        raise SystemExit("Git-комплект содержит другую ревизию")
    return data["manifest"]


def load_images(path, manifest, snapshot, lock, save):
    refs = set(manifest["images"].values())
    ownership = snapshot.parent / "imported-images.json"
    tracked = set(json.loads(ownership.read_text())) if ownership.exists() else set()
    for ref in refs:
        if subprocess.run(["docker", "image", "inspect", ref], stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode:
            tracked.add(ref)
    save(ownership, sorted(tracked))
    subprocess.run(["docker", "image", "load", "-i", path / "images.tar"], check=True,
                   stdout=subprocess.DEVNULL, pass_fds=(lock.fileno(),))
    for service, ref in manifest["images"].items():
        image = json.loads(subprocess.check_output(["docker", "image", "inspect", ref]))[0]
        if image["Descriptor"]["digest"] != ref.split("@")[1]:
            raise SystemExit("Docker загрузил другой digest для " + service)
        if service in APPLICATION_SERVICES and (image["Config"].get("Labels") or {}).get(
                "org.opencontainers.image.revision") != manifest["revision"]:
            raise SystemExit("OCI revision образа отличается для " + service)
