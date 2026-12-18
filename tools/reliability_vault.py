"""UTC retention and verification of the private vault's recovery points."""

from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import stat
import tempfile

import backup

FINGERPRINTS = {"materials", "orders", "payments", "purchases", "rights", "objects", "sources"}


def require(condition):
    if not condition:
        raise ValueError("Не пройдена проверка надёжности")


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as out:
        json.dump(data, out)
    Path(out.name).replace(path)


def read(path):
    return json.loads(path.read_text())


def age(now, stamp):
    seconds = (now - datetime.fromisoformat(stamp)).total_seconds()
    require(seconds >= 0)
    return math.ceil(seconds)


POINT_KEY = r"[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{12}"
DAYS = 30
CONTENTS = (*backup.FILES, "backup.json", "sources.tar")
SEAL = "receipt-sha256.json"
CACHE = "verified-days.json"
INVALID = (ValueError, TypeError, KeyError, OverflowError, RecursionError)
DAMAGED = (*INVALID, OSError)


def utc(stamp):
    value = datetime.fromisoformat(stamp)
    require(value.tzinfo is not None)
    return value.astimezone(timezone.utc)


def key_for(stamp):
    return utc(stamp).strftime("%Y-%m-%d-%H%M%S%f")


def recorded_at(record):
    fingerprints = record["fingerprints"]
    require(
        isinstance(fingerprints, dict)
        and set(fingerprints) == FINGERPRINTS
        and all(re.fullmatch("[a-f0-9]{64}", value) for value in fingerprints.values())
    )
    return record["recordedAt"]


def selected(marker):
    require(not marker.is_symlink() and marker.is_file())
    key = read(marker)
    require(re.fullmatch(POINT_KEY, key))
    if marker.name != "latest":
        require(marker.name == "daily-" + key[:10])
    return marker.parent / key


def save_receipt(point, record, manifest):
    path = point / "receipt.json"
    write(
        path,
        dict(
            format=2, record=record, manifest=manifest, sources=backup.digest(point / "sources.tar")
        ),
    )
    write(point / SEAL, hashlib.sha256(path.read_bytes()).hexdigest())


def read_receipt(point):
    require(not point.is_symlink() and point.is_dir())
    path = point / "receipt.json"
    require(not path.is_symlink() and path.is_file())
    raw = path.read_bytes()
    receipt = json.loads(raw)
    fields = {"record", "manifest", "sources"}
    seal = point / SEAL
    if "format" in receipt or seal.is_symlink() or seal.exists():
        require(not seal.is_symlink() and seal.is_file())
        require(read(seal) == hashlib.sha256(raw).hexdigest() and receipt["format"] == 2)
        fields.add("format")
    require(set(receipt) == fields and re.fullmatch("[a-f0-9]{64}", receipt["sources"]))
    require(point.name == key_for(recorded_at(receipt["record"])))
    return receipt


def verify_point(point, receipt):
    for name in CONTENTS:
        path = point / name
        require(not path.is_symlink() and path.is_file())
    require(
        backup.inspect(point) == receipt["manifest"]
        and backup.digest(point / "sources.tar") == receipt["sources"]
    )


def signature(point, now):
    # Recheck immutable points at least daily, spreading the 30 reads across UTC.
    require(not point.is_symlink() and point.is_dir())
    day = datetime.strptime(point.name[:10], "%Y-%m-%d").date()
    slot = (day.toordinal() % DAYS) * (timedelta(days=1) / DAYS)
    state = [(now - slot).date().isoformat()]
    for name in (*CONTENTS, "receipt.json", SEAL):
        try:
            info = (point / name).lstat()
        except FileNotFoundError:
            if name == SEAL:  # Older receipts predate the separate checksum.
                state.append(None)
                continue
            raise
        require(stat.S_ISREG(info.st_mode))
        state.append((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))
    return hashlib.sha256(json.dumps(state).encode()).hexdigest()


def cached_results(vault):
    path = vault / CACHE
    try:
        require(not path.is_symlink() and path.is_file())
        cache = read(path)
        require(isinstance(cache, dict))
        return cache
    except DAMAGED:
        return {}


def checked(point, now, prior):
    stamp = signature(point, now)
    if prior == stamp:
        return True, stamp
    if prior == "failed-" + stamp:
        return False, prior
    try:
        verify_point(point, read_receipt(point))
        valid = True
    except INVALID:
        # A checksum mismatch is stable. An I/O error must be retried next time.
        valid = False
    require(signature(point, now) == stamp)
    return valid, stamp if valid else "failed-" + stamp


def grouped_points(vault):
    groups = {}
    for point in vault.iterdir():
        if re.fullmatch(POINT_KEY, point.name):
            groups.setdefault(point.name[:10], []).append(point)
    return groups


def daily_point(marker, points):
    point = selected(marker)
    require(point == min(points))
    return point


def daily_copies(vault, now, today):
    previous = cached_results(vault)
    groups = grouped_points(vault)
    results = previous.copy()
    total = 0
    for offset in range(DAYS):
        date = str(today - timedelta(days=offset))
        day = vault / ("daily-" + date)
        try:
            point = daily_point(day, groups[date])
            valid, proof = checked(point, now, previous.get(point.name))
            require(point == selected(day))
            results[point.name] = proof
            total += int(valid)
        except DAMAGED:
            continue
    if results != previous:
        write(vault / CACHE, results)
    return total


def expire(vault, now):
    latest = selected(vault / "latest")
    cache = cached_results(vault)
    groups = grouped_points(vault)
    results = {p.name: cache[p.name] for group in groups.values() for p in group if p.name in cache}
    for date, points in groups.items():
        marker = vault / ("daily-" + date)
        try:
            retained = daily_point(marker, points)
            due = []
            for point in points:
                if point == latest:
                    continue
                seconds = age(now, read_receipt(point)["record"]["recordedAt"])
                if seconds > (DAYS * 86400 if point == retained else 3600):
                    due.append(point)
            if not due:
                continue
            # A damaged daily point must never displace a usable fallback.
            for point in sorted(set(due) | {retained}):
                valid, results[point.name] = checked(point, now, cache.get(point.name))
                require(valid)
            require(selected(marker) == retained)
        except DAMAGED:
            continue
        for point in due:
            shutil.rmtree(point)
            results.pop(point.name, None)
        if retained in due:
            marker.unlink()
    if results != cache:
        write(vault / CACHE, results)
