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
DAMAGED = (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError)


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


def read_receipt(point):
    require(not point.is_symlink() and point.is_dir())
    path = point / "receipt.json"
    require(not path.is_symlink() and path.is_file())
    receipt = read(path)
    require(point.name == key_for(recorded_at(receipt["record"])))
    return receipt


def verify_point(point, receipt):
    for name in (*backup.FILES, "backup.json", "sources.tar"):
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
    slot = (day.toordinal() % 30) * (timedelta(days=1) / 30)
    state = [(now - slot).date().isoformat()]
    for name in (*backup.FILES, "sources.tar", "backup.json", "receipt.json"):
        info = (point / name).lstat()
        require(stat.S_ISREG(info.st_mode))
        state.append((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))
    return hashlib.sha256(json.dumps(state).encode()).hexdigest()


def daily_copies(vault, now, today):
    cache = vault / "verified-days.json"
    try:
        require(not cache.is_symlink() and cache.is_file())
        previous = read(cache)
        require(isinstance(previous, dict))
    except DAMAGED:
        previous = {}
    verified = {}
    for offset in range(30):
        day = vault / ("daily-" + str(today - timedelta(days=offset)))
        try:
            point = selected(day)
            state = signature(point, now)
            if previous.get(point.name) != state:
                verify_point(point, read_receipt(point))
                require(state == signature(point, now) and point == selected(day))
            verified[point.name] = state
        except DAMAGED:
            continue
    if verified != previous:
        write(cache, verified)
    return len(verified)


def expire(vault, now):
    # If a receipt or the retention decision is ambiguous, keep the point.
    latest = selected(vault / "latest")
    for point in vault.iterdir():
        if not re.fullmatch(POINT_KEY, point.name) or point == latest:
            continue
        day = vault / ("daily-" + point.name[:10])
        try:
            seconds = age(now, read_receipt(point)["record"]["recordedAt"])
            retained = selected(day)
            if retained != point:
                require(retained.name < point.name)
                read_receipt(retained)
        except DAMAGED:
            continue
        if retained == point:
            if seconds <= 30 * 86400:
                continue
            day.unlink()
        if seconds > 3600:
            shutil.rmtree(point)
