"""One request to the GitHub API of this repository through `gh`. A failure or a silence of a minute is an exception."""
import json
import os
import subprocess

REPOSITORY = os.environ.get("GITHUB_REPOSITORY") or "KirillSachkov/author-platform"


def api(path, data=None):
    """Read the answer. With `data` send it by POST."""
    command = ["gh", "api", f"repos/{REPOSITORY}/{path}"]
    if data is not None:
        command[2:2] = ["--method", "POST", "--input", "-"]
    reply = subprocess.run(command, input=None if data is None else json.dumps(data), check=True, stdout=subprocess.PIPE,
                           text=True, timeout=60)
    return json.loads(reply.stdout)
