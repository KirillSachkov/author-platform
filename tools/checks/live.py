#!/usr/bin/env python3
"""Open the released site as a guest and check what a visitor needs. It only reads.

At the public address the pages have to open and the closed ones to refuse. On the server, asked through
tools/deploy.py, all five services have to run this release and keep running. It signs in nobody and buys
nothing. What is on sale and which lesson is open is known only to the owner's private file
~/.config/author-platform/live-check.json: see docs/design/deploy.md.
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
# Nothing is on sale: the form of the "offer" entry and the label of that mode on the club page.
NOT_SELLING = {"closed": "Набор закрыт", "waitlist": "Лист ожидания"}
SELLING = '"offer": {"path": "/offers/<id>", "price": "990 ₽"}'
OPEN_LESSON, CLOSED_LESSON = '"lesson": {"path": "/lessons/<id>", "text": "Первый урок"}', '"lesson": {"closed": "/lessons/<id>"}'
ADVICE = {"offer": f'offer: впиши {SELLING}. Если продажи закрыты, "offer": "closed", если в клубе лист ожидания, "offer": "waitlist"',
          "lesson": f"lesson: впиши {OPEN_LESSON} или, если открытых уроков нет, {CLOSED_LESSON}"}


def plain(text):
    """Text as a visitor reads it: prices and titles carry non-breaking spaces and HTML entities."""
    return " ".join(unescape(text).split())


def fits(value, shape):
    return (isinstance(value, dict) and set(value) == set(shape)
            and all(isinstance(value[key], str) and re.fullmatch(shape[key], plain(value[key])) for key in shape))


def read_expected(private_json):
    """What the owner says a guest can see now. Both entries are required: a skipped check would look like a passed one."""
    known = {"offer": lambda value: isinstance(value, str) and value in NOT_SELLING or fits(value, OFFER),
             "lesson": lambda value: fits(value, {"path": LESSON, "text": ".+"}) or fits(value, {"closed": LESSON})}
    value = private_json(Path(PRIVATE).expanduser(), "Личный файл проверки " + PRIVATE,
                         ". Создай его с правами 0600:\n" + "\n".join(ADVICE.values()))
    if not isinstance(value, dict) or not set(value) <= set(known):
        raise SystemExit(f"В {PRIVATE} нужны только две записи:\n" + "\n".join(ADVICE.values()))
    wrong = [ADVICE[name] for name, right in known.items() if name not in value or not right(value[name])]
    if wrong:
        raise SystemExit(f"В {PRIVATE} не хватает записи или она неверна:\n" + "\n".join(wrong))
    return value


def private_pages(expected):
    """Address → (status, texts). Without sales a card may stay in the list, so its price is what must not be there."""
    offer, lesson = expected["offer"], expected["lesson"]
    if isinstance(offer, str):
        pages = {"/offers": PAGES["/offers"], "/club": (200, [*PAGES["/club"][1], NOT_SELLING[offer]])}
    else:
        # The words of the payment button: a price beside a button that does not work is not a sale.
        pages = {offer["path"]: (200, ["Оплатить · " + offer["price"]])}
    return {**pages, **({lesson["closed"]: (401, [])} if "closed" in lesson else {lesson["path"]: (200, [lesson["text"]])})}


def price(text):
    found = re.search(OFFER["price"], plain(text))
    return found and found[0]


def lesson_hint(lesson):
    if "closed" in lesson:
        return f"В личном файле этот урок закрыт для гостя. Если его открыли намеренно, впиши {OPEN_LESSON}. Если его удалили, укажи другой закрытый урок"
    return ('В личном файле этот урок открыт гостю. Если изменился его текст, исправь "text". '
            f"Если открытых уроков больше нет, впиши {CLOSED_LESSON}")


def offer_hint(offer, answers):
    """Name the form that fits what the pages show now. Empty when they do not tell it."""
    if isinstance(offer, dict) and (button := re.search("Оплатить · (" + OFFER["price"] + ")", plain(answers[offer["path"]][1]))):
        return f'На кнопке {button[1]}. Если цена новая, исправь "price"'
    if any(answers[path][0] != 200 for path in ("/offers", "/club")):
        return ""
    form = next((form for form, label in NOT_SELLING.items() if label in plain(answers["/club"][1])), None)
    if not form or any(price(answers[path][1]) for path in ("/offers", "/club")):
        return "Если на сайте теперь продаётся другое, впиши " + SELLING
    return "" if form == offer else f'Если продажи изменили намеренно, впиши "offer": "{form}"'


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
    private = private_pages(expected) if expected else {}
    unsold = ("/offers", "/club") if expected and isinstance(expected["offer"], str) else ()
    pages = {**PAGES, **private}
    with ThreadPoolExecutor(4) as pool:
        answers = dict(zip(pages, pool.map(lambda path: read(origin, path), pages)))
        assets = sorted(set(ASSET.findall(answers["/"][1])))
        files = dict(zip(assets, pool.map(lambda path: read(origin, path), assets)))
    for path, (status, text, seconds) in answers.items():
        wanted, words = pages[path]
        missing = [word for word in words if plain(word) not in plain(text)]
        if status != wanted:
            fault = f"{path}: ответ {status or text} вместо {wanted}"
        elif missing:
            fault = f"{path}: нет текста «{'», «'.join(missing)}»"
        elif path in unsold and price(text):
            fault = f"{path}: видна цена {price(text)}, а в личном файле продажи закрыты"
        else:
            if seconds > SLOW_SECONDS:
                print(f"Медленно: {path} открывается {seconds:.0f} с")
            continue
        hint = ""
        if path in private and status in (200, 401, 403, 404):
            hint = lesson_hint(expected["lesson"]) if "/lessons/" in path else offer_hint(expected["offer"], answers)
        wrong.append(fault + (f". {hint}. Файл: {PRIVATE}" if hint else ""))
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
        elif name == "worker" and service["working"] is None:
            wrong[name] = "не удалось проверить, обращается ли он к базе"
    return wrong


def settle_services(look, revision, pause):
    """Two looks in a row without a fault at the same processes: one look at a crash loop may find it running."""
    before, clean, fault = None, False, {}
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
        wrong = service_problems(facts["services"], revision)
        if clean and not wrong:
            return []
        before, clean, fault = started, not wrong, wrong or fault
    return [f"{name}: {reason}" for name, reason in fault.items()]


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
