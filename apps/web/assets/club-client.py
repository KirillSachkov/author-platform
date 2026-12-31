"""Receive a club selection in a new directory. Python 3.9+, standard library."""
import argparse
from contextlib import closing
from datetime import datetime
import hashlib
import http.client
import json
from pathlib import Path
from queue import Empty, SimpleQueue
import re
import sys
from threading import Thread
import time
from urllib.parse import urlsplit


API = "/api/v1/courses/club-library/"
LIMIT = 512 * 1024
PUBLIC_ID = r"[A-Za-z0-9_-]{1,128}"
ERRORS = {
    403: "В выдаче отказано. Проверьте членство в клубе.",
    404: "Запрос не найден.",
    409: "Запрос уже использован или состав изменился.",
    410: "Срок истёк или запрос отменён.",
    429: "Слишком много запросов. Попробуйте позже.",
}


class Refused(Exception):
    pass


def require(condition, reason="Некорректный ответ платформы."):
    if not condition:
        raise Refused(reason)


def exchange(origin, operation, payload):
    url = urlsplit(origin)
    connection = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    with closing(connection(url.hostname, url.port, timeout=10)) as client:
        client.request("POST", API + operation, json.dumps(payload).encode(),
                       {"Content-Type": "application/json"})
        with client.getresponse() as response:
            require(not 300 <= response.status < 400, "Перенаправление запрещено.")
            require(response.status in (200, 202),
                    ERRORS.get(response.status, "Платформа отклонила запрос."))
            require(response.headers.get_content_type() == "application/json")
            limit = LIMIT if operation == "receive" and response.status == 200 else 4096
            raw = response.read(limit + 1)
            require(len(raw) <= limit)
            return response.status, raw


def post(origin, operation, payload, timeout=10):
    # Socket timeouts alone do not bound DNS or a slow stream of response bytes.
    result = SimpleQueue()

    def request():
        try:
            result.put(exchange(origin, operation, payload))
        except Refused as error:
            result.put(error)
        except Exception:
            result.put(Refused("Ошибка связи с платформой."))

    Thread(target=request, daemon=True).start()
    try:
        reply = result.get(timeout=max(0, min(timeout, 10)))
    except Empty:
        raise Refused("Истекло время ожидания ответа.") from None
    if isinstance(reply, Refused):
        raise reply
    return reply


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def unique_object(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj


def parse(raw):
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)


def receive(origin, selection_id, choice, digest):
    payload = {"selectionId": selection_id}
    if choice:
        payload["choice"] = choice
    status, raw = post(origin, "start", payload)
    require(status == 200)
    start = parse(raw)
    if choice:
        require(isinstance(start, dict))
        digest = start.pop("sha256", None)
        require(matches("[a-f0-9]{64}", digest))
    require(isinstance(start, dict) and set(start) == {"id", "code", "secret", "expiresAt"})
    require(matches(PUBLIC_ID, start["id"]) and matches(r"[0-9]{6}", start["code"]))
    require(matches(r"[A-Za-z0-9_-]{43}", start["secret"]))
    require(matches(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z",
                    start["expiresAt"]))
    expires = datetime.fromisoformat(start["expiresAt"][:-1] + "+00:00").timestamp()
    deadline = time.monotonic() + min(300, expires - time.time())
    expired = "Срок подтверждения истёк."
    require(time.monotonic() < deadline, expired)
    print(origin + "/club-library/confirm/" + start["id"])
    print("Код:", start["code"])
    if choice:
        print("SHA-256", digest)
    print("Действует до", start["expiresAt"], flush=True)
    poll = {"id": start["id"], "secret": start["secret"]}
    while time.monotonic() < deadline:
        status, raw = post(origin, "receive", poll, deadline - time.monotonic())
        require(time.monotonic() < deadline, expired)
        if status == 200:
            require(sha256(raw) == digest, "Хеш состава не совпадает.")
            return raw
        require(parse(raw) == {"status": "pending"})
        time.sleep(max(0, min(2, deadline - time.monotonic())))
    raise Refused(expired)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def check_path(path, paths):
    require(isinstance(path, str) and 1 <= len(path) <= 160)
    prefix = ""
    for part in path.split("/"):
        require(matches(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}", part) and not part.endswith("."))
        require(not matches(r"CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9]", part.split(".")[0].upper()))
        prefix = prefix + "/" + part if prefix else part
        key = prefix.lower()
        if key in paths:
            require(prefix != path and paths[key] == prefix, "Совпадение путей в комплекте.")
        else:
            paths[key] = None if prefix == path else prefix


def check_identity(item):
    require(isinstance(item, dict) and matches("[a-z][a-z0-9-]{0,47}", item.get("id")))
    require(matches(r"(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}", item.get("version")))


def unpack(raw):
    require(len(raw) <= LIMIT)
    bundle = parse(raw)
    check_identity(bundle)
    require(type(bundle.get("format")) is int and bundle["format"] == 1 and bundle.get("access") == "club")
    components = bundle.get("components")
    require(isinstance(components, list) and 1 <= len(components) <= 64)
    paths, files = {}, {}
    seen = set()
    for component in components:
        check_identity(component)
        require(component["id"] not in seen)
        seen.add(component["id"])
        entries = component.get("files")
        require(isinstance(entries, list) and 1 <= len(entries) <= 64)
        for file in entries:
            require(isinstance(file, dict) and set(file) == {"path", "data", "sha256"})
            check_path(file["path"], paths)
            require(isinstance(file["data"], str) and "\0" not in file["data"])
            data = file["data"].encode("utf-8")
            require(1 <= len(data) <= 128 * 1024 and len(files) < 256)
            require(sha256(data) == file["sha256"], "Контрольная сумма файла не совпадает.")
            files[file["path"]] = data
    return bundle, files


def previous_snapshot(folder, output):
    snapshot = folder / "bundle.json"
    require(not folder.is_symlink() and not snapshot.is_symlink() and snapshot.is_file(),
            "В прежней папке нужен файл bundle.json.")
    require(folder.resolve() not in output.resolve().parents,
            "Выберите папку вне прежней установки.")
    with snapshot.open("rb") as source:
        return unpack(source.read(LIMIT + 1))


def compare(previous, bundle, files):
    old, old_files = previous
    require(old["id"] == bundle["id"], "Прежний комплект имеет другой идентификатор.")
    print("Сравнение с прежним снимком", old["version"], "→", bundle["version"])
    before = {c["id"]: c for c in old["components"]}
    after = {c["id"]: c for c in bundle["components"]}
    for key in sorted(before.keys() | after.keys()):
        if before.get(key) != after.get(key):
            print(key, before.get(key, {}).get("version", "–"), "→",
                  after.get(key, {}).get("version", "–"))
    print("Файлы (+ добавлен, – исключён, ~ изменён)")
    for path in sorted(old_files.keys() | files.keys()):
        if old_files.get(path) != files.get(path):
            print("+" if path not in old_files else "–" if path not in files else "~", path)
    if old == bundle:
        print("Изменений нет.")


def write_file(path, data):
    with path.open("xb") as target:
        target.write(data)


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False, description="Получить комплект клуба в новую папку.")
    parser.add_argument("--origin", required=True)
    parser.add_argument("--selection-id", required=True)
    parser.add_argument("--bundle")
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--component", action="append")
    scope.add_argument("--collection", action="append")
    scope.add_argument("--whole", action="store_true")
    scope.add_argument("--sha256")  # Legacy exact selections only.
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    require(matches(r"(?:https://[a-zA-Z0-9.-]+|http://127\.0\.0\.1)(?::[1-9][0-9]{0,4})?",
                    args.origin), "Укажите адрес платформы без пути и параметров.")
    require(matches(PUBLIC_ID, args.selection_id), "Проверьте идентификатор выбора.")
    choice = None
    if args.sha256 is not None:
        require(args.bundle is None and matches("[a-f0-9]{64}", args.sha256),
                "Проверьте идентификатор выбора и хеш состава.")
    else:
        require(matches(r"[a-z][a-z0-9-]{0,47}@[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}", args.bundle),
                "Укажите комплект и версию через --bundle.")
        if args.component:
            require(len(set(args.component)) == len(args.component) <= 64 and
                    all(matches("[a-z][a-z0-9-]{0,47}", key) for key in args.component),
                    "Проверьте список компонентов.")
        if args.collection:
            require(len(args.collection) == 1 and matches("[a-z][a-z0-9-]{0,47}", args.collection[0]),
                    "Проверьте идентификатор подборки.")
            choice = {"collectionId": args.collection[0]}
        else:
            choice = {"whole": True} if args.whole else {"components": args.component}
    require(args.output.parent.is_dir() and not args.output.is_symlink() and
            not args.output.exists(), "Укажите новую папку в существующем каталоге.")
    previous = previous_snapshot(args.previous, args.output) if args.previous else None
    raw = receive(args.origin, args.selection_id, choice, args.sha256)
    bundle, files = unpack(raw)
    if choice:
        require(bundle["id"] + "@" + bundle["version"] == args.bundle, "Другой комплект или версия.")
    roots = args.component
    if args.collection:
        items = bundle.get("collections")
        require(isinstance(items, list) and len(items) == 1 and isinstance(items[0], dict)
                and items[0].get("id") == args.collection[0], "Другая подборка.")
        roots = items[0].get("components")
        require(isinstance(roots, list) and 1 <= len(roots) <= 64
                and all(isinstance(key, str) for key in roots) and len(set(roots)) == len(roots))
    if roots:
        parts = {c["id"]: c for c in bundle["components"]}
        needed = set()
        pending = list(roots)
        while pending:
            key = pending.pop()
            require(isinstance(key, str) and key in parts)
            if key not in needed:
                needed.add(key)
                links = parts[key].get("required")
                require(isinstance(links, list) and len(links) <= 64)
                pending.extend(links)
        require(needed == parts.keys(), "Состав шире выбранного.")
    if previous:
        compare(previous, bundle, files)
    args.output.mkdir(mode=0o700)
    for name, data in files.items():
        path = args.output / "files" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        write_file(path, data)
    write_file(args.output / "bundle.json", raw)
    print("Получено в", args.output)
    print("Изучите изменения. Перенос в проект требует отдельного согласия.")


if __name__ == "__main__":
    try:
        main()
    except Refused as error:
        sys.exit(str(error))
    except KeyboardInterrupt:
        sys.exit("Получение остановлено.")
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        sys.exit("Не удалось получить или сохранить комплект.")
