#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["telethon==1.42.0"]
# ///
"""Record the members of the former groups on the day of the move.

A bot cannot list a group, so the owner signs in with their own Telegram account.
The sign-in is asked for in the terminal, kept in memory and closed at the end.
Nothing is sent or changed in Telegram. The result is private: keep it outside Git.

uv run --script tools/transfer_roster.py --community -100… --course -100… \
    --monthly monthly.txt --refused refused.txt --out roster.json
"""
import argparse
from datetime import datetime, timezone
from getpass import getpass
import json
import os
from pathlib import Path
import re


def identifiers(path):
    """One Telegram ID per line. A name or @username is an error, never a silent skip."""
    result = []
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        line = line.split("#")[0].strip()
        if not line:
            continue
        if not re.fullmatch(r"[1-9]\d{0,15}", line):
            raise SystemExit(f"{path}, строка {number}: нужен числовой Telegram ID")
        result.append(line)
    return sorted(set(result))


def refusals(path):
    """Lines like «123456 refund». Reasons: refund, revoked, blocked, service."""
    result = {}
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        line = line.split("#")[0].strip()
        if not line:
            continue
        match = re.fullmatch(r"([1-9]\d{0,15})\s+(refund|revoked|blocked|service)", line)
        if not match:
            raise SystemExit(f"{path}, строка {number}: нужен Telegram ID и причина refund, revoked, blocked или service")
        result[match[1]] = match[2]
    return [dict(telegram=key, reason=reason) for key, reason in sorted(result.items())]


def group(kind, chat, people, total):
    """People are (id, bot, deleted). An incomplete list would silently leave members out."""
    if len(people) < total:
        raise SystemExit(f"Группа {chat}: получено {len(people)} из {total}. Нужны права администратора, список не сохранён")
    members = sorted({str(person) for person, bot, deleted in people if not bot and not deleted})
    return dict(kind=kind, chat=chat, members=members)


def roster(groups, monthly, refused, revision, now):
    cutover = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return dict(schema=1, revision=revision, cutover=cutover, groups=groups, monthly=monthly, refused=refused)


def save(path, value):
    # A new private file only. An earlier list is evidence and is never overwritten.
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as file:
        json.dump(value, file, ensure_ascii=False, indent=1)


def collect(chats):
    from telethon.sessions import MemorySession
    from telethon.sync import TelegramClient

    print("Создай приложение на https://my.telegram.org/apps и введи его данные.")
    client = TelegramClient(MemorySession(), int(input("api_id: ")), getpass("api_hash: "))
    client.start(phone=lambda: input("Телефон: "), password=lambda: getpass("Пароль 2FA: "))
    try:
        # A new session knows no groups by number until it reads the list of chats.
        client.get_dialogs()
        result = []
        for kind, chat in chats:
            people = client.get_participants(int(chat))
            result.append(group(kind, chat, [(p.id, p.bot, p.deleted) for p in people], people.total))
        return result
    finally:
        client.log_out()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--community", action="append", required=True, help="номер группы клуба, можно несколько раз")
    parser.add_argument("--course", action="append", default=[], help="номер группы прошлого курса")
    parser.add_argument("--monthly", required=True, help="файл с Telegram ID помесячных подписчиков")
    parser.add_argument("--refused", required=True, help="файл с Telegram ID и причинами отказа")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    # Check the owner's files before asking for a sign-in.
    monthly, refused = identifiers(args.monthly), refusals(args.refused)
    if Path(args.out).exists():
        raise SystemExit(f"{args.out} уже существует")
    now = datetime.now(timezone.utc)
    chats = [("community", c) for c in args.community] + [("course", c) for c in args.course]
    value = roster(collect(chats), monthly, refused, 1, now)
    save(args.out, value)
    for entry in value["groups"]:
        print(f"{entry['kind']} {entry['chat']}: {len(entry['members'])}")
    print(f"Помесячных: {len(monthly)}, отказов: {len(refused)}. Список сохранён в {args.out}")


if __name__ == "__main__":
    main()
