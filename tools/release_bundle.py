"""Transfer an exact Git revision and OCI images without Docker credentials or runtime state."""
import copy
import hashlib
import hmac
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

from tools.release import IMAGE_REF, correct_revision_label, validate_manifest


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
    media_type = "application/vnd.oci.image.index.v1+json"
    if (not isinstance(index, dict) or index.get("schemaVersion") != 2 or index.get("mediaType") != media_type
            or not isinstance(index.get("manifests"), list)):
        raise SystemExit("Некорректный заголовок OCI-индекса")
    descriptors = {}
    for entry in index["manifests"]:
        if (not isinstance(entry, dict) or not isinstance(entry.get("digest"), str)
                or not re.fullmatch(r"sha256:[a-f0-9]{64}", entry["digest"])
                or not isinstance(entry.get("mediaType"), str)
                or type(entry.get("size")) is not int or entry["size"] <= 0
                or not isinstance(entry.get("annotations", {}), dict)
                or not all(isinstance(v, str) for v in entry.get("annotations", {}).values())):
            raise SystemExit("Некорректный дескриптор OCI-индекса")
        descriptors[entry["digest"]] = entry
    refs = sorted({canonical(ref) for ref in manifest["images"].values()})
    if set(descriptors) != {ref.split("@")[1] for ref in refs}:
        raise SystemExit("Состав OCI-архива отличается от манифеста")
    entries = []
    for ref in refs:
        entry = copy.deepcopy(descriptors[ref.split("@")[1]])
        entry["annotations"] = {"io.containerd.image.name": ref}
        entries.append(entry)
    return dict(schemaVersion=2, mediaType=media_type, manifests=entries)


def platform():
    return subprocess.check_output(["docker", "version", "--format", "{{.Server.Os}}/{{.Server.Arch}}"], text=True).strip()


def export_bundle(destination, manifest, root, lock):
    shallow = subprocess.check_output(["git", "rev-parse", "--is-shallow-repository"], cwd=root, text=True).strip()
    if shallow == "true":
        raise SystemExit("Для переноса нужна полная Git-история. Выполни git fetch --unshallow")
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


def verify_archive(path, manifest):
    try:
        with tarfile.open(path, mode="r:") as archive:
            members = archive.getmembers()
            names = {member.name for member in members}
            if (len(names) != len(members) or "index.json" not in names or "oci-layout" not in names
                    or any(not (member.isfile() or member.isdir()) or not re.fullmatch(
                        r"(?:index\.json|oci-layout|blobs(?:/sha256(?:/[a-f0-9]{64})?)?)", member.name)
                           for member in members)):
                raise SystemExit("Некорректный состав файлов OCI-архива")
            if not all(archive.getmember(name).isfile() for name in ("index.json", "oci-layout")):
                raise SystemExit("Метаданные OCI должны быть обычными файлами")
            layout = json.load(archive.extractfile("oci-layout"))
            if not isinstance(layout, dict) or layout.get("imageLayoutVersion") != "1.0.0":
                raise SystemExit("Неподдерживаемая версия OCI layout")
            index = json.load(archive.extractfile("index.json"))
            if index != transport_index(index, manifest):
                raise SystemExit("OCI-архив содержит другие имена или digest образов")
    except (tarfile.TarError, ValueError, OSError):
        raise SystemExit("Некорректный OCI-архив выпуска") from None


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
    verify_archive(path / "images.tar", data["manifest"])
    heads = subprocess.check_output(["git", "bundle", "list-heads", path / "source.bundle", "HEAD"], text=True)
    if heads.strip() != revision + " HEAD":
        raise SystemExit("Git-комплект содержит другую ревизию")
    return data["manifest"]


def ownership_signature(state, images):
    data = json.dumps([state["project"], state["daemon"], images], separators=(",", ":")).encode()
    return hmac.digest(state["password"].encode(), b"imported-images-v1:" + data, "sha256").hex()


def owned_images(state):
    path = Path(state["snapshot"]).parent / "imported-images.json"
    if not path.exists():
        return []
    try:
        receipt = json.loads(path.read_text())
        if (isinstance(receipt, dict) and set(receipt) == {"images", "signature"}
                and isinstance(receipt["images"], list) and isinstance(receipt["signature"], str)
                and all(isinstance(ref, str) and IMAGE_REF.fullmatch(ref) for ref in receipt["images"])
                and hmac.compare_digest(receipt["signature"], ownership_signature(state, receipt["images"]))):
            return receipt["images"]
    except (ValueError, TypeError):
        pass
    raise SystemExit("Владение импортированными образами не подтверждено, ресурсы сохранены")


def image_missing(ref):
    result = subprocess.run(["docker", "image", "inspect", "--format", "{{.Id}}", ref], capture_output=True, text=True)
    if result.returncode == 0:
        return False
    if result.stderr.strip() in ("Error response from daemon: No such image: " + ref, "Error: No such image: " + ref):
        return True
    raise SystemExit("Docker не подтвердил наличие или отсутствие образа " + ref)


def load_images(path, manifest, state, lock, save):
    refs = set(manifest["images"].values())
    ownership = Path(state["snapshot"]).parent / "imported-images.json"
    tracked = set(owned_images(state))
    for ref in refs:
        if image_missing(ref):
            tracked.add(ref)
    images = sorted(tracked)
    save(ownership, dict(images=images, signature=ownership_signature(state, images)))
    subprocess.run(["docker", "image", "load", "-i", path / "images.tar"], check=True,
                   stdout=subprocess.DEVNULL, pass_fds=(lock.fileno(),))
    for service, ref in manifest["images"].items():
        image = json.loads(subprocess.check_output(["docker", "image", "inspect", ref]))[0]
        if image["Descriptor"]["digest"] != ref.split("@")[1]:
            raise SystemExit("Docker загрузил другой digest для " + service)
        if not correct_revision_label(service, image["Config"], manifest["revision"]):
            raise SystemExit("OCI revision образа отличается для " + service)
