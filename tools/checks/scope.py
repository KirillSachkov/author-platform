"""Tell CI whether a pull request changes nothing but documents.

Prints documents=true only when every changed file is Markdown that no build or test reads.
Without a base, as on main, the full check runs. Any doubt means the full check.
"""
import re
import subprocess
import sys

DOCUMENT = re.compile(r"(?:docs/.+|\.agents/.+|[^/]+)\.md")


def documents_only(paths):
    return bool(paths) and all(DOCUMENT.fullmatch(path) for path in paths)


def changed(base, head="HEAD"):
    # Without rename detection a file moved into docs/ also reports its old path.
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", f"{base}...{head}"],
                         check=True, capture_output=True, text=True).stdout
    return [path for path in out.split("\0") if path]


if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else ""
    paths = changed(base) if base else []
    print("documents=" + str(documents_only(paths)).lower())
    print("\n".join(paths) or "No base: full check", file=sys.stderr)
