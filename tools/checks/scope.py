"""Choose the CI route of a pull request.

documents=true: only Markdown that no build or test reads, the short check is enough.
heavy=true: the change reaches storage, delivery or the stand itself, so backup, release,
stand and transfer rehearsals run before the merge. Otherwise they run on main.
deploy=true: the change reaches the installer, so its long rehearsal runs before the merge too.
On main it always runs before the image is published.
Without a base, as on main, or without a change everything runs.
"""
import re
import subprocess
import sys

DOCUMENT = re.compile(r"(?:docs/.+|\.agents/.+|[^/]+)\.md")
HEAVY = re.compile(
    r"stand|compose[^/]*\.yaml|Dockerfile|\.dockerignore|\.node-version|package(?:-lock)?\.json|\.github/.+"
    r"|tools/(?!checks/).+|apps/telegram/.+|packages/(?:contracts|runtime)/telegram[^/]*"
    r"|(?:apps|packages)/(?:.+/)?transfer(?:/.+|[^/]*)|apps/server/(?:worker|roster|operator)\.ts|apps/server/modules/[^/]+/migrations/.+"
    r"|apps/server/modules/materials/adapters/objects\.ts"
    r"|tests/(?:author-acceptance|author_evidence|backup|deploy|import-release|library_rehearsal|previous-|publish-|release|reliability|scenario-|stand-"
    r"|test-callback|roster|transfer|video-privacy).*")

DEPLOY = re.compile(
    r"stand|compose[^/]*\.yaml|Dockerfile|\.dockerignore|\.github/.+|tools/(?:deploy|release|publish_image|migrate)[^/]*"
    r"|tests/(?:deploy|publish-|release).*")


def route(paths):
    return {"documents": bool(paths) and all(DOCUMENT.fullmatch(path) for path in paths),
            "heavy": not paths or any(HEAVY.fullmatch(path) for path in paths),
            "deploy": not paths or any(DEPLOY.fullmatch(path) for path in paths)}


def changed(base, head="HEAD"):
    # Without rename detection a moved file also reports its old path.
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", f"{base}...{head}"],
                         check=True, capture_output=True, text=True).stdout
    return [path for path in out.split("\0") if path]


if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else ""
    for name, value in route(changed(base) if base else []).items():
        print(f"{name}={str(value).lower()}")
