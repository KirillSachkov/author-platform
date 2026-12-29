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
  | \b(?P<required>(?:ALTER\s+(?:COLUMN\s+)?[\w$]+\s+)?SET\s+NOT\s+NULL|ADD\s+(?:CONSTRAINT\s+[\w$]+\s+)?NOT\s+NULL)\b
  | \b(?P<update>UPDATE\s+(?:ONLY\s+)?[\w$]+(?:\s*\.\s*[\w$]+)*(?:\s*\*)?\s+(?:(?:AS\s+)?[\w$]+\s+)?SET)\b
  | \b(?P<merge>THEN\s+UPDATE\s+SET)\b
  | \b(?P<column>ADD\s+(?:COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?|(?!(?:COLUMN|CONSTRAINT|CHECK|UNIQUE|PRIMARY|FOREIGN|EXCLUDE)\b))
      [\w$]+\s+[\w$"])
  | \b(?P<constraint>ADD\s+(?:CONSTRAINT|CHECK|UNIQUE|PRIMARY\s+KEY|FOREIGN\s+KEY|EXCLUDE)|CREATE\s+UNIQUE\s+INDEX)\b
  | (?P<psql>\\\S+)""", re.IGNORECASE | re.VERBOSE)
MEANING = dict(drop="удаляет", delete="стирает строки", truncate="очищает таблицу", rename="переименовывает или переносит",
               type="меняет тип", required="запрещает пустое значение", update="меняет строки", merge="меняет строки",
               rewrite="меняет все строки: нет WHERE", column="новый обязательный столбец без значения по умолчанию",
               constraint="новое ограничение на готовой таблице", psql="команда psql, её действие здесь не видно",
               hidden="команда собирается при выполнении, её текст здесь не виден", broken="файл не удалось разобрать с этого места")
# Shown for the reader, and the release goes on. A constraint the data breaks fails on the fresh copy, before the
# working site is touched. The rest stops the release: it loses data, or the previous version cannot write any more.
SHOWN = {"update", "merge", "constraint"}
# With IF NOT EXISTS the table may be an old one, with rows.
CREATED = re.compile(r"\bCREATE\s+(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?!IF\b)([\w$.]+)", re.IGNORECASE)
INDEXED = re.compile(r"[^;(]*?\bON\s+(?:ONLY\s+)?([\w$.]+)", re.IGNORECASE)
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
                    " ".join(command.split())[:100], kind not in SHOWN) for position, kind, command, live in found]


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


def own(masked, start, stop=";"):
    """The words of one command or action outside brackets, up to its end."""
    depth, words = 0, []
    for mark in masked[start:]:
        depth += (mark == "(") - (mark == ")")
        if depth < 0 or not depth and mark in stop:
            break
        words.append(mark if not depth else " ")
    return "".join(words)


def judged(kind, shown, masked, match, table, nested):
    """What the command does to the rows that exist, or None when it cannot touch them."""
    # A block may create the table only under a condition.
    created = set() if nested else {shown[slice(*item.span(1))] for item in CREATED.finditer(masked, 0, match.start())}
    if kind == "update":
        target = re.compile(r"UPDATE\s+(?:ONLY\s+)?([\w$.]+)", re.IGNORECASE).match(masked, match.start())
        if shown[slice(*target.span(1))] in created:
            return None
        return kind if re.search(r"\bWHERE\b(?!\s+(?:true|(\d+)\s*=\s*\1)\s*(?:$|\bRETURNING\b))", own(masked, match.start()), re.IGNORECASE) else "rewrite"
    if kind == "column":
        # The match ends on the first letter of the type. SET DEFAULT is what a foreign key does later.
        rule = re.sub(r"\bSET\s+DEFAULT\b", "", own(masked, match.end() - 1, ",;"), flags=re.IGNORECASE)
        filled = re.search(r"\bDEFAULT\b(?!\s+NULL\b)|\bGENERATED\b|^(?:NOT\s+EXISTS\s+[\w$]+\s+)?(?:small|big)?serial[248]?\b", rule, re.IGNORECASE)
        if filled or not re.search(r"\bNOT\s+NULL\b|\bPRIMARY\s+KEY\b", rule, re.IGNORECASE):
            return None
    if kind in ("column", "constraint"):
        index = INDEXED.match(masked, match.end())
        table = table or index and shown[slice(*index.span(1))]
        return None if table in created else kind
    return kind


def commands(shown, masked, offset, nested, runs):
    for match in COMMAND.finditer(masked):
        kind = match.lastgroup
        if not kind or kind in ("update", "merge", "column", "constraint") and not runs:
            continue
        opening = masked.rfind(";", 0, match.start()) + 1
        tables = list(TABLE.finditer(masked, opening, match.start()))
        start = match.start() + len(re.match(r"(?:THEN\s+)?", match[0], re.IGNORECASE)[0])
        # One ALTER TABLE carries several actions: show this one and the name of its table.
        end = re.compile(r"(?:\([^()]*\)|[^,;])*" if tables else r"[^;]*").match(masked, start).end()
        table = shown[slice(*tables[-1].span(1))] if tables else ""
        kind = judged(kind, shown, masked, match, table, nested)
        if kind:
            yield offset + start, kind, (table and table + " ") + shown[start:end], runs
    for match in re.finditer(EXECUTE, masked, re.IGNORECASE) if nested else ():
        rest = masked[match.end():].split(";")[0]
        literal = READABLE.match(rest)
        pattern = shown[slice(*(match.end() + edge for edge in literal.span("text")))] if literal else ""
        if not literal or "||" in rest or literal["format"] and re.search(r"%[-\d$*]*s", pattern):
            yield offset + match.start(), "hidden", shown[match.start():match.end() + len(rest)], runs
