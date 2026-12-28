#!/usr/bin/env python3
"""Open the released site as a guest and check what a visitor needs. It only reads.

tools/deploy.py proves that the services run. This proves that the pages open and closed pages refuse at
the public address. It signs in nobody and buys nothing. Extra pages, such as an open lesson or an offer
with its price, come from the owner's private file ~/.config/author-platform/live-check.json: {"/path": "text the page must contain"}.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
import json
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urljoin
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
PAGES = {"/": (200, ["Получить код", "Войти через Telegram"]), "/courses": (200, ["Курсы"]), "/offers": (200, ["Предложения"]),
         "/club": (200, ["Клуб"]), "/courses/library": (401, []), "/author": (401, [])}
ASSET = re.compile(r'(?:src|href)="(/[^"]+\.(?:js|css|woff2)[^"]*)"')
SLOW_SECONDS = 5
ATTEMPTS, PAUSE_SECONDS = 3, 5


def read(origin, path):
    """Return (status, text, seconds). Status 0 means no answer from the page itself."""
    started, address = time.monotonic(), urljoin(origin, path)
    try:
        with urlopen(Request(address, headers={"User-Agent": "release-check"}), timeout=20) as reply:
            status, raw = reply.status, reply.read()
            if reply.url != address:
                return 0, "переход на " + reply.url, time.monotonic() - started
    except HTTPError as error:
        status, raw = error.code, b""
        error.close()
    except (OSError, HTTPException) as error:
        return 0, str(error) or type(error).__name__, time.monotonic() - started
    return status, raw.decode("utf-8", "replace"), time.monotonic() - started


def check(origin, revision, extra):
    """Everything that is wrong for a visitor. An empty list means the release holds."""
    wrong = []
    status, text, _ = read(origin, "/api/v1/stand")
    try:
        live = json.loads(text)["revision"] if status == 200 else None
    except (ValueError, KeyError, TypeError):
        live = None
    if live != revision:
        wrong.append(f"Версия на сайте: {live[:8] if live else 'неизвестна'}, нужна {revision[:8]}")
    pages = {**PAGES, **{path: (200, [words]) for path, words in extra.items()}}
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(pages, pool.map(lambda path: read(origin, path), pages)))
        assets = sorted(set(ASSET.findall(answers["/"][1])))
        files = dict(zip(assets, pool.map(lambda path: read(origin, path), assets)))
    for path, (status, text, seconds) in answers.items():
        expected, words = pages[path]
        if status != expected:
            wrong.append(f"{path}: ответ {status or text} вместо {expected}")
        elif missing := [word for word in words if word not in text]:
            wrong.append(f"{path}: нет текста «{'», «'.join(missing)}»")
        elif seconds > SLOW_SECONDS:
            print(f"Медленно: {path} открывается {seconds:.0f} с")
    if not assets:
        wrong.append("/: нет ни скриптов, ни стилей")
    wrong += [f"{path.split('?')[0]}: ответ {status or text}" for path, (status, text, _) in files.items() if status != 200]
    print(f"Проверено страниц: {len(pages)}, файлов главной: {len(files)}")
    return wrong


def settle(origin, revision, extra, pause=PAUSE_SECONDS):
    """Only what stays wrong counts: one lost answer is no reason to roll a release back."""
    for attempt in range(ATTEMPTS):
        wrong = check(origin, revision, extra)
        if not wrong:
            break
        if attempt + 1 < ATTEMPTS:
            time.sleep(pause)
    return wrong


def main():
    parser = argparse.ArgumentParser(description="Проверка сайта после выпуска глазами гостя")
    parser.add_argument("revision", help="полный SHA выпуска")
    parser.add_argument("--url", help="другой адрес, например локального стенда")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.revision):
        parser.error("нужен полный SHA из 40 знаков")
    extra = {}
    if not args.url:
        sys.path.insert(0, str(ROOT))
        from tools.deploy import read_settings
        args.url = read_settings()["origin"]
        private = Path.home() / ".config/author-platform/live-check.json"
        if private.exists():
            extra = json.loads(private.read_text())
        else:
            print(f"Нет {private}: открытый урок и цена на витрине не проверены")
    wrong = settle(args.url, args.revision, extra)
    for reason in wrong:
        print("Ошибка: " + reason, file=sys.stderr)
    if wrong:
        raise SystemExit(1)
    print("Сайт работает для гостя")


if __name__ == "__main__":
    main()
