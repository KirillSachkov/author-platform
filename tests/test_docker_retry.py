"""One visible retry for two named failures of the infrastructure, none for anything else.

The first two texts are copied from Harness runs 51759367793 and 51913189750.
"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import docker_retry  # noqa: E402

SNAPSHOT = ('ERROR: failed to build: failed to solve: failed to prepare extraction snapshot "extract-79976111-Lz1M '
            'sha256:6eceee8ae10cede7497409d0e94a6b07032fe3430f2bc283a551faa95da7623c": parent snapshot '
            'sha256:17194bcca73bdc8447755e8978306208809438ae4f4173ad7907704f2a1ff58e does not exist: not found')
REGISTRY = ('Error response from daemon: Get "https://ghcr.io/v2/": net/http: request canceled while waiting for connection '
            '(Client.Timeout exceeded while awaiting headers)')
BUILDER = ('ERROR: failed to solve: node:24: failed to resolve source metadata for docker.io/library/node:24: failed to do request: '
           'Head "https://registry-1.docker.io/v2/library/node/manifests/24": dial tcp: lookup registry-1.docker.io: no such host')
OTHER = (
    "ERROR: failed to solve: process \"/bin/sh -c npm ci\" did not complete successfully: exit code: 1",
    "npm error network request to https://registry.npmjs.org/yaml failed, reason: connect ETIMEDOUT",
    "Error response from daemon: manifest for ghcr.io/axllent/mailpit:v1 not found",
    'Error response from daemon: Get "https://ghcr.io/v2/": denied: permission denied',
    'Error: Get "https://api.example.test/v2/": net/http: TLS handshake timeout',
    "dependency failed to start: container ap-1-postgres-1 is unhealthy",
    "failed to get layer: snapshot does not exist",
    "",
)


class DockerRetryTest(unittest.TestCase):
    def attempt(self, *texts, actions="true"):
        """Run a command that fails with each text in turn, then succeeds. Return the result, calls, log and summary."""
        with tempfile.TemporaryDirectory() as folder:
            calls, summary, log = (Path(folder) / name for name in ("calls", "summary", "log"))
            script = Path(folder) / "docker"
            script.write_text(f"#!{sys.executable}\nimport sys\nfrom pathlib import Path\ncalls, texts = Path({str(calls)!r}), {texts!r}\n"
                              "turn = len(calls.read_text()) if calls.exists() else 0\ncalls.write_text('x' * (turn + 1))\nprint('answer', turn)\n"
                              "if turn < len(texts):\n    sys.exit(texts[turn] or 1)\n")
            script.chmod(0o755)
            call = (f"import sys; sys.path.insert(0, {str(ROOT)!r})\nfrom tools import docker_retry\n"
                    f"result = docker_retry.run([{str(script)!r}, 'build', '--secret-value'], stdout=-1, text=True, pause=0)\n"
                    "print(result.returncode, result.stdout.strip())\n")
            run = subprocess.run([sys.executable, "-c", call], capture_output=True, text=True, check=True,
                                 env=dict(os.environ, GITHUB_ACTIONS=actions, GITHUB_STEP_SUMMARY=str(summary)))
            return run.stdout.strip(), len(calls.read_text()), run.stderr, summary.read_text() if summary.exists() else ""

    def test_a_named_failure_gets_one_visible_retry(self):
        for text in (SNAPSHOT, REGISTRY, BUILDER):
            with self.subTest(text):
                outcome, calls, log, summary = self.attempt(text)
                self.assertEqual((outcome, calls), ("0 answer 1", 2))
                self.assertIn(text, log)
                self.assertIn("::warning::", log)
                self.assertIn("docker build", log)
                self.assertIn("docker build", summary)
                self.assertNotIn("--secret-value", log + summary)

    def test_the_second_failure_stands(self):
        outcome, calls, log, _ = self.attempt(REGISTRY, REGISTRY, REGISTRY)
        self.assertEqual((outcome, calls), ("1 answer 1", 2))
        self.assertEqual(log.count("::warning::"), 1)

    def test_any_other_failure_is_final(self):
        for text in OTHER:
            with self.subTest(text):
                outcome, calls, log, summary = self.attempt(text)
                self.assertEqual((outcome, calls, summary), ("1 answer 0", 1, ""))
                self.assertNotIn("::warning::", log)

    def test_a_computer_outside_actions_never_retries(self):
        self.assertEqual(self.attempt(REGISTRY, actions="")[:2], ("1 answer 0", 1))

    def test_the_caller_keeps_its_streams_and_exceptions(self):
        command = [sys.executable, "-c", "import sys; print('out'); sys.exit('why')"]
        for actions in ("true", ""):
            with self.subTest(actions), patch.dict(os.environ, GITHUB_ACTIONS=actions):
                result = docker_retry.run(command, capture_output=True, text=True)
                self.assertEqual((result.stdout, result.stderr), ("out\n", "why\n"))
                with self.assertRaises(subprocess.CalledProcessError) as error:
                    docker_retry.run(command, capture_output=True, text=True, check=True)
                self.assertEqual(error.exception.stderr, "why\n")


if __name__ == "__main__":
    unittest.main()
