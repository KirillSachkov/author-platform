"""Find in a migration what the previous version or the data may not survive. See docs/design/deploy.md.

This is a reader of SQL text, not a parser of the language: in doubt it reports. Text of the same length replaces
comments, strings and quoted names, so a word inside them is never a command and every position keeps its line.
A placeholder of format() stands for a name: %I, %1$I, %s, %L.
"""
from dataclasses import dataclass
import re

TOKEN = re.compile(r"""
    (?P<comment>--[^\n]*)
  | (?P<escaped>[eE]'(?:[^'\\]|\\.|'')*')
  | (?P<string>'(?:[^']|'')*')
  | (?P<name>"(?:[^"]|"")*"|%(?:\d+\$)?-?(?:\d+|\*(?:\d+\$)?)?[sIL])
  | (?P<dollar>\$(?P<tag>(?:[^\W\d]\w*)?)\$(?P<inside>.*?)\$(?P=tag)\$)
  | [^\W\d][\w$]* | \$?\d+ | \s+
  | (?P<broken>['"$])
  | .""", re.DOTALL | re.VERBOSE)
# The first alternative that matches wins: one without a name takes a harmless form out of the search.
COMMAND = re.compile(r"""
    \bON\s+COMMIT\s+DROP\b | \bDROP\s+(?:NOT\s+NULL|DEFAULT)\b
  | \b(?P<drop>DROP)\b
  | \b(?P<delete>DELETE\s+FROM|THEN\s+DELETE)\b
  | \b(?:OR|BEFORE|AFTER)\s+TRUNCATE\b | \b(?:GRANT|REVOKE)\s[\w\s,()]*\bTRUNCATE\b
  | \b(?P<truncate>TRUNCATE)\b
  | \b(?P<rename>RENAME|SET\s+SCHEMA)\b
  | \b(?P<type>ALTER\s+(?:(?:COLUMN|ATTRIBUTE)\s+)?(?!(?:TABLE|COLUMN)\b)[\w$]+\s+(?:SET\s+DATA\s+)?TYPE)\b
  | \b(?P<required>(?:ALTER\s+(?:COLUMN\s+)?[\w$]+\s+)?SET\s+NOT\s+NULL)\b
  | \b(?P<update>UPDATE\s+(?:ONLY\s+)?[\w$.]+\s+(?:(?:AS\s+)?[\w$]+\s+)?SET)\b
  | (?P<psql>\\\S+)""", re.IGNORECASE | re.VERBOSE)
MEANING = dict(drop="удаляет", delete="стирает строки", truncate="очищает таблицу", rename="переименовывает или переносит",
               type="меняет тип", required="запрещает пустое значение", update="меняет строки",
               psql="команда psql, её действие здесь не видно", hidden="команда собирается при выполнении, её текст здесь не виден",
               broken="файл не удалось разобрать с этого места")
TABLE = re.compile(r"\bALTER\s+(?:FOREIGN\s+)?TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([\w$.]+)", re.IGNORECASE)
# A string right after these words is code: a function, a DO block or a command that a block runs.
FUNCTION = re.compile(r"\bAS\s*$", re.IGNORECASE)
BLOCK = re.compile(r"\bDO(?:\s+LANGUAGE\s+\S+)?\s*$", re.IGNORECASE)
EXECUTE = r"\bEXECUTE\b(?!\s+(?:FUNCTION|PROCEDURE|ON)\b)"
DYNAMIC = re.compile(EXECUTE + r"[\s(]*(?:format\s*\(\s*)?$", re.IGNORECASE)
READABLE = re.compile(r"[\s(]*(?P<format>format\s*\(\s*)?(?P<text>'x*')(?!\s*')", re.IGNORECASE)


@dataclass(frozen=True)
class Finding:
    line: int
    meaning: str
    command: str
    dangerous: bool


def findings(text):
    """Everything worth the owner's look, in the order of the file."""
    found = sorted(scan(text), key=lambda item: item[0])
    return [Finding(text.count("\n", 0, position) + 1, ("" if live else "в функции: ") + MEANING[kind],
                    " ".join(command.split())[:100], kind != "update") for position, kind, command, live in found]


def blank(text):
    return re.sub(r"[^\n]", " ", text)


def comment_end(text, start):
    """PostgreSQL nests block comments."""
    depth = 0
    for mark in re.compile(r"/\*|\*/").finditer(text, start):
        depth += 1 if mark[0] == "/*" else -1
        if not depth:
            return mark.end()
    return None


def scan(text, offset=0, nested=False, runs=True):
    """Yield (position, kind, command, runs). `runs` is false in a function: the migration only stores its text."""
    shown, masked, inner, position = "", "", [], 0
    while position < len(text):
        if text.startswith("/*", position):
            end = comment_end(text, position)
            if end is None:
                break
            shown, masked = shown + blank(text[position:end]), masked + blank(text[position:end])
            position = end
            continue
        token = TOKEN.match(text, position)
        raw = token[0]
        if token["broken"]:
            break
        if token["comment"]:
            shown, masked = shown + blank(raw), masked + blank(raw)
        elif token["name"]:
            shown, masked = shown + raw, masked + "x" * len(raw)
        elif token["string"] or token["escaped"] or token["dollar"]:
            if FUNCTION.search(masked) or BLOCK.search(masked) or nested and DYNAMIC.search(masked):
                inner.append((position, token, runs and not FUNCTION.search(masked)))
            shown, masked = shown + raw, masked + "'" + "x" * (len(raw) - 2) + "'"
        else:
            shown, masked = shown + raw, masked + raw
        position = token.end()
    else:
        position = None
    if position is not None:
        yield offset + position, "broken", text[position:].split("\n")[0], runs
    yield from commands(shown, masked, offset, nested, runs)
    for start, token, live in inner:
        yield from scan(*code(token, offset + start), nested=True, runs=live)


def code(token, start):
    """The text inside the quotes with every character in its place."""
    if token["dollar"]:
        return token["inside"], start + token.start("inside") - token.start()
    if token["escaped"]:
        return re.sub(r"\\.|''", lambda pair: "' " if "'" in pair[0] else "  ", token[0][2:-1], flags=re.DOTALL), start + 2
    return token[0][1:-1].replace("''", "' "), start + 1


def commands(shown, masked, offset, nested, runs):
    for match in COMMAND.finditer(masked):
        kind = match.lastgroup
        if not kind or kind == "update" and not runs:
            continue
        opening = masked.rfind(";", 0, match.start()) + 1
        tables = list(TABLE.finditer(masked, opening, match.start()))
        start = match.start() + (len(match[0]) - len("DELETE") if match[0].upper().startswith("THEN") else 0)
        # One ALTER TABLE carries several actions: show this one and the name of its table.
        end = re.compile(r"(?:\([^()]*\)|[^,;])*" if tables else r"[^;]*").match(masked, start).end()
        table = shown[slice(*tables[-1].span(1))] + " " if tables else ""
        yield offset + start, kind, table + shown[start:end], runs
    for match in re.finditer(EXECUTE, masked, re.IGNORECASE) if nested else ():
        rest = masked[match.end():].split(";")[0]
        literal = READABLE.match(rest)
        pattern = shown[slice(*(match.end() + edge for edge in literal.span("text")))] if literal else ""
        if not literal or "||" in rest or literal["format"] and re.search(r"%[-\d$*]*s", pattern):
            yield offset + match.start(), "hidden", shown[match.start():match.end() + len(rest)], runs
