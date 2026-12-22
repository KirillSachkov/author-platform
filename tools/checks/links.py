"""Fail when a relative Markdown link points to a missing file or heading."""
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

LINK = re.compile(r"""\]\(<?(?!https?:|mailto:|tel:)([^)\s>]+)>?(?:\s+["'][^)]*["'])?\)""")
FENCE = re.compile(r"^(```|~~~).*?^\1", re.M | re.S)
CODE = re.compile(r"`[^`\n]*`")


def anchors(text):
    """Heading anchors as GitHub makes them."""
    found = {}
    for title in re.findall(r"^#{1,6} +(.+?) *#* *$", FENCE.sub("", text), re.M):
        title = re.sub(r"\[([^]]*)\]\([^)]*\)", r"\1", title)
        slug = re.sub(r"[^\w\- ]", "", title.lower()).replace(" ", "-")
        count = found.get(slug, 0)
        found[slug] = count + 1
        yield slug if not count else f"{slug}-{count}"


def broken(root, files):
    for name in files:
        text = CODE.sub("", FENCE.sub("", (root / name).read_text()))
        for link in LINK.findall(text):
            path, _, anchor = unquote(link).partition("#")
            target = (root / name).parent / path if path else root / name
            if not target.exists():
                yield f"{name}: нет файла {link}"
            elif anchor and target.suffix == ".md" and anchor not in anchors(target.read_text()):
                yield f"{name}: нет раздела {link}"


if __name__ == "__main__":
    listed = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.md"],
                            check=True, capture_output=True, text=True).stdout
    problems = list(broken(Path.cwd(), [name for name in listed.split("\0") if name and Path(name).exists()]))
    print("\n".join(problems))
    sys.exit(bool(problems))
