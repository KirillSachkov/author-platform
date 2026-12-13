"""Install the test-only server beside the synthetic signature from the built image."""
from pathlib import Path
import subprocess
import time


def start_bank(container, profile=None):
    def ready():
        probe = """fetch('http://127.0.0.1:9866/ready',{signal:AbortSignal.timeout(1000)})
          .then(async r=>{if(!r.ok||await r.text()!=='ready')process.exit(1)})
          .catch(()=>process.exit(1))"""
        return subprocess.run(["docker", "exec", container, "node", "-e", probe],
                              capture_output=True, timeout=5).returncode == 0

    if ready():
        return
    target = "/tmp/bank/tests/commerce-bank-fixture.mjs"
    source = Path(__file__).with_name("commerce-bank-fixture.mjs")
    subprocess.run(["docker", "exec", "-i", container, "sh", "-ec",
                    "mkdir -p /tmp/bank/tests /tmp/bank/tools/scenarios; "
                    "cp tools/scenarios/bank-signature.mjs /tmp/bank/tools/scenarios/; "
                    "cat > " + target], input=source.read_bytes(), check=True)
    env = ["--env-file", profile] if profile else []
    subprocess.run(["docker", "exec", "-d", *env, container, "node", target], check=True)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if ready():
            return
        time.sleep(.2)
    raise RuntimeError("Synthetic bank did not become ready")
