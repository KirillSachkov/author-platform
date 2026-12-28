#!/usr/bin/env python3
"""Open the released site as a guest and check what a visitor needs. It only reads.

tools/deploy.py proves that the services run. This proves that the pages open and closed pages refuse at
the public address. It signs in nobody and buys nothing. What is on sale and which lesson is open is known
only to the owner's private file ~/.config/author-platform/live-check.json: see docs/design/deploy.md.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html import unescape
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
LOOKS = 8  # Docker may call a new container "starting" for half a minute.
SERVICES = ("api", "web", "worker", "telegram", "bridge")
PRIVATE = "~/.config/author-platform/live-check.json"
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
OFFER = {"path": f"/offers/{UUID}", "price": r"\d{1,3}(?: \d{3})*(?:,\d\d)? ₽"}
LESSON = f"(?:/courses/{UUID})?/lessons/{UUID}"
# The two forms of each entry of the private file: what a guest may use and what is closed.
FORMS = {"offer": ('"offer": {"path": "/offers/<id>", "price": "990 ₽"}', '"offer": "closed"'),
         "lesson": ('"lesson": {"path": "/lessons/<id>", "text": "Первый урок"}', '"lesson": {"closed": "/lessons/<id>"}')}


def plain(text):
    """Text as a visitor reads it: prices and titles carry non-breaking spaces and HTML entities."""
    return " ".join(unescape(text).split())


def fits(value, shape):
    return (isinstance(value, dict) and set(value) == set(shape)
            and all(isinstance(value[key], str) and re.fullmatch(shape[key], plain(value[key])) for key in shape))


def read_expected(private_json):
    """What the owner says a guest can see now. Both entries are required: a skipped check would look like a passed one."""
    known = {"offer": lambda value: value == "closed" or fits(value, OFFER),
             "lesson": lambda value: fits(value, {"path": LESSON, "text": ".+"}) or fits(value, {"closed": LESSON})}
    advice = {name: f"{name}: впиши {used} или, если это закрыто, {closed}" for name, (used, closed) in FORMS.items()}
    value = private_json(Path(PRIVATE).expanduser(), "Личный файл проверки " + PRIVATE,
                         ". Создай его с правами 0600:\n" + "\n".join(advice.values()))
    if not isinstance(value, dict) or not set(value) <= set(known):
        raise SystemExit(f"В {PRIVATE} нужны только две записи:\n" + "\n".join(advice.values()))
    wrong = [advice[name] for name, right in known.items() if name not in value or not right(value[name])]
    if wrong:
        raise SystemExit(f"В {PRIVATE} не хватает записи или она неверна:\n" + "\n".join(wrong))
    return value


def private_pages(expected):
    """Address → (status, texts, what to update when the site was changed on purpose)."""
    pages, offer, lesson = {}, expected["offer"], expected["lesson"]
    if offer == "closed":
        hint = "В личном файле продажи закрыты. Если их открыли, впиши " + FORMS["offer"][0]
        pages["/offers"] = (200, [*PAGES["/offers"][1], "Доступных предложений пока нет."], hint)
        pages["/club"] = (200, [*PAGES["/club"][1], "Набор закрыт"], hint)
    else:
        # The words of the payment button: a price beside a button that does not work is not a sale.
        pages[offer["path"]] = (200, ["Оплатить · " + offer["price"]],
                                'Если цена новая, исправь "price". Если продажи закрыли, впиши ' + FORMS["offer"][1])
    if "closed" in lesson:
        pages[lesson["closed"]] = (401, [], "Этот урок закрыт для гостя. Если его открыли намеренно, впиши " + FORMS["lesson"][0]
                                   + ". Если его удалили, укажи другой закрытый урок")
    else:
        pages[lesson["path"]] = (200, [lesson["text"]], 'Этот урок открыт гостю. Если изменился его текст, исправь "text". '
                                 "Если открытых уроков больше нет, впиши " + FORMS["lesson"][1])
    return pages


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


def check(origin, revision, expected=None):
    """Everything that is wrong for a visitor. An empty list means the release holds."""
    wrong = []
    status, text, _ = read(origin, "/api/v1/stand")
    try:
        live = json.loads(text)["revision"] if status == 200 else None
    except (ValueError, KeyError, TypeError):
        live = None
    if live != revision:
        wrong.append(f"Версия на сайте: {live[:8] if live else 'неизвестна'}, нужна {revision[:8]}")
    pages = {**{path: (*page, None) for path, page in PAGES.items()}, **(private_pages(expected) if expected else {})}
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(pages, pool.map(lambda path: read(origin, path), pages)))
        assets = sorted(set(ASSET.findall(answers["/"][1])))
        files = dict(zip(assets, pool.map(lambda path: read(origin, path), assets)))
    for path, (status, text, seconds) in answers.items():
        wanted, words, hint = pages[path]
        hint = f". {hint}. Файл: {PRIVATE}" if hint and status in (200, 401, 403, 404) else ""
        if status != wanted:
            wrong.append(f"{path}: ответ {status or text} вместо {wanted}{hint}")
        elif missing := [word for word in words if plain(word) not in plain(text)]:
            wrong.append(f"{path}: нет текста «{'», «'.join(missing)}»{hint}")
        elif seconds > SLOW_SECONDS:
            print(f"Медленно: {path} открывается {seconds:.0f} с")
    if not assets:
        wrong.append("/: нет ни скриптов, ни стилей")
    wrong += [f"{path.split('?')[0]}: ответ {status or text}" for path, (status, text, _) in files.items() if status != 200]
    print(f"Проверено страниц: {len(pages)}, файлов главной: {len(files)}")
    return wrong


def settle(origin, revision, expected=None, pause=PAUSE_SECONDS):
    """Only what stays wrong counts: one lost answer is no reason to roll a release back."""
    for attempt in range(ATTEMPTS):
        wrong = check(origin, revision, expected)
        if not wrong:
            break
        if attempt + 1 < ATTEMPTS:
            time.sleep(pause)
    return wrong


def service_problems(services, revision):
    """Service name to what is wrong with it."""
    wrong = {}
    for name in SERVICES:
        service = services.get(name)
        if not service:
            wrong[name] = "нет контейнера"
        elif service["restarting"]:
            wrong[name] = "перезапускается"
        elif not service["running"]:
            wrong[name] = "остановлен"
        elif service["revision"] != revision:
            wrong[name] = f"версия {service['revision'][:8] if service['revision'] else 'неизвестна'}, нужна {revision[:8]}"
        elif service["health"] == "unhealthy":
            wrong[name] = "нездоров"
        elif service["health"] == "starting":
            wrong[name] = "ещё запускается"
        elif service["answer"] != 200:
            wrong[name] = "проверка здоровья " + (f"ответила {service['answer']}" if service["answer"] else "не ответила")
        elif service["working"] is False:
            wrong[name] = "не обращается к базе больше минуты"
    return wrong


def settle_services(look, revision, pause):
    """Two looks in a row without a fault at the same processes: one look at a crash loop may find it running."""
    before, wrong = None, {}
    for attempt in range(LOOKS):
        if attempt:
            time.sleep(pause)
        try:
            facts = look()
        except SystemExit as error:
            return [str(error)]
        if facts["busy"]:
            return ["На сервере идёт выпуск, повтори проверку после него"]
        started = {name: service["started"] for name, service in facts["services"].items()}
        again = [name for name in SERVICES if before and before.get(name) != started.get(name)]
        if again:
            return [name + ": перезапускается" for name in again]
        settled, wrong = before and not wrong, service_problems(facts["services"], revision)
        if settled and not wrong:
            break
        before = started
    return [f"{name}: {reason}" for name, reason in wrong.items()]


def main(arguments=None):
    parser = argparse.ArgumentParser(description="Проверка сайта после выпуска глазами гостя")
    parser.add_argument("revision", help="полный SHA выпуска")
    parser.add_argument("--url", help="адрес локального стенда: проверяются только страницы, без личного файла и сервера")
    args = parser.parse_args(arguments)
    if not re.fullmatch(r"[a-f0-9]{40}", args.revision):
        parser.error("нужен полный SHA из 40 знаков")
    expected = None
    if args.url:
        print("Цена, урок и сервисы не проверены: это не рабочий сайт")
    else:
        sys.path.insert(0, str(ROOT))
        from tools import deploy
        settings = deploy.read_settings()
        args.url = settings["origin"]
        expected = read_expected(deploy.private_json)
    wrong = settle(args.url, args.revision, expected)
    if expected:
        wrong = [*wrong, *settle_services(lambda: deploy.host_facts(settings), args.revision, PAUSE_SECONDS)]
    for reason in wrong:
        print("Ошибка: " + reason, file=sys.stderr)
    if wrong:
        raise SystemExit(1)
    print("Сайт работает для гостя" + (", сервисы работают" if expected else ""))


if __name__ == "__main__":
    main()
