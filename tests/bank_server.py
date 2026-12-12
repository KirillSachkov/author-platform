"""Install the test-only server beside the synthetic signature from the built image."""
from pathlib import Path
import subprocess


def start_bank(container, profile=None):
    target = "/tmp/bank/tests/commerce-bank-fixture.mjs"
    source = Path(__file__).with_name("commerce-bank-fixture.mjs")
    subprocess.run(["docker", "exec", "-i", container, "sh", "-ec",
                    "mkdir -p /tmp/bank/tests /tmp/bank/tools/scenarios; "
                    "cp tools/scenarios/bank-signature.mjs /tmp/bank/tools/scenarios/; "
                    "cat > " + target], input=source.read_bytes(), check=True)
    env = ["--env-file", profile] if profile else []
    subprocess.run(["docker", "exec", "-d", *env, container, "node", target], check=True)
