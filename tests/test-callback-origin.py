import argparse
import base64
import hashlib
import hmac
import http.client
import json
import re
import subprocess
import sys
import time
from contextlib import contextmanager
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
WEBHOOK = "/integrations/kinescope/v1/webhook"
DRM = "/integrations/kinescope/v1/authorize"
BANK = "/billing/tbank/notification"
VIDEO = "29ae3041-e726-47b6-b721-9408614a54bc"
WEBHOOK_BODY = {"event": "media.update.status", "data": {"id": VIDEO, "status": "done"}}
DRM_BODY = {"type": "vod", "id": VIDEO, "token": "synthetic-playback"}
BANK_BODY = {
    "TerminalKey": "SYNTHETICDEMO",
    "OrderId": "synthetic-order",
    "Success": True,
    "Status": "CONFIRMED",
    "PaymentId": "900001",
    "ErrorCode": "0",
    "Amount": 500,
    "Data": {"purpose": "synthetic"},
}
BANK_PASSWORD = "synthetic-password"
# Independent example in lexicographic key order from the provider contract.
BANK_TOKEN = hashlib.sha256(
    b"5000synthetic-ordersynthetic-password900001CONFIRMEDtrueSYNTHETICDEMO"
).hexdigest()


def basic_headers(name, password):
    encoded = base64.b64encode(f"{name}:{password}".encode()).decode()
    return {"Authorization": f"Basic {encoded}"}


class SyntheticCallbacks(BaseHTTPRequestHandler):
    timeout = 5

    def do_POST(self):
        try:
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        except ValueError:
            self.reply(400)
            return
        if not isinstance(body, dict) or self.headers.get_content_type() != "application/json":
            self.reply(400)
            return
        match self.path:
            case "/integrations/kinescope/v1/webhook":
                if not self.valid_basic("webhook"):
                    self.reply(401)
                else:
                    self.reply(200 if body == WEBHOOK_BODY else 400)
            case "/integrations/kinescope/v1/authorize":
                if not self.valid_basic("drm"):
                    self.reply(401)
                else:
                    self.reply(200 if body == DRM_BODY else 403)
            case "/billing/tbank/notification":
                token = body.pop("Token", "")
                scalars = {
                    key: json.dumps(value) if isinstance(value, bool) else str(value)
                    for key, value in body.items()
                    if isinstance(value, (str, int))
                }
                scalars["Password"] = BANK_PASSWORD
                value = "".join(scalars[key] for key in sorted(scalars))
                expected = hashlib.sha256(value.encode()).hexdigest()
                if (
                    body != BANK_BODY
                    or not isinstance(token, str)
                    or not hmac.compare_digest(token.encode(), expected.encode())
                ):
                    self.reply(400)
                else:
                    self.reply(200, b"OK")
            case _:
                # The relay must block this even if the upstream serves it.
                self.reply(200, b"private")

    def valid_basic(self, name):
        expected = basic_headers(name, "synthetic-password")["Authorization"]
        return hmac.compare_digest(self.headers.get("Authorization", "").encode(), expected.encode())

    def reply(self, status, body=b""):
        self.send_response(status)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        pass


@contextmanager
def server():
    with ThreadingHTTPServer(("127.0.0.1", 0), SyntheticCallbacks) as listener:
        thread = Thread(target=listener.serve_forever)
        thread.start()
        try:
            yield listener.server_port
        finally:
            listener.shutdown()
            thread.join()


def request(origin, method, path, body=None, headers=None):
    url = urlsplit(origin)
    connection = http.client.HTTPConnection(url.hostname, url.port, timeout=5)
    request_headers = {"Content-Type": "application/json", **(headers or {})}
    try:
        data = json.dumps(body).encode() if body is not None else None
        connection.request(method, path, body=data, headers=request_headers)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


def https_request(origin, method, path, body=None, headers=None, *, doh_url=None):
    command = [
        "curl", "--disable", "--silent", "--path-as-is", "--proto", "=https",
        "--max-time", "8", "--retry", "2", "--request", method, "--write-out", "%{http_code}",
    ]
    if doh_url:
        command.extend(["--doh-url", doh_url])
    for name, value in {"Content-Type": "application/json", **(headers or {})}.items():
        command.extend(["--header", f"{name}: {value}"])
    data = json.dumps(body).encode() if body is not None else None
    if data is not None:
        command.extend(["--data-binary", "@-"])
    response = subprocess.run([*command, origin + path], input=data, capture_output=True)
    if response.returncode:
        raise OSError(f"{method} {path}: curl exited with status {response.returncode}")
    return int(response.stdout[-3:]), response.stdout[:-3]


def verify(send, url):
    webhook_headers = basic_headers("webhook", "synthetic-password")
    drm_headers = basic_headers("drm", "synthetic-password")
    assert send(url, "POST", WEBHOOK, WEBHOOK_BODY, webhook_headers) == (200, b"")
    assert send(url, "POST", WEBHOOK, WEBHOOK_BODY)[0] == 401
    assert send(url, "POST", WEBHOOK, WEBHOOK_BODY, drm_headers)[0] == 401
    assert send(url, "POST", DRM, DRM_BODY, drm_headers) == (200, b"")
    assert send(url, "POST", DRM, DRM_BODY, webhook_headers)[0] == 401
    assert send(url, "POST", DRM, {**DRM_BODY, "token": ""}, drm_headers)[0] == 403
    assert send(url, "POST", BANK, {**BANK_BODY, "Token": BANK_TOKEN}) == (200, b"OK")
    assert send(url, "POST", BANK, BANK_BODY)[0] == 400
    assert send(url, "POST", BANK, {**BANK_BODY, "Token": "0" * 64})[0] == 400
    assert send(url, "POST", BANK, {**BANK_BODY, "Amount": 600, "Token": BANK_TOKEN})[0] == 400

    paths = [
        "/", "/account", "/author/verification", "/health", "/api/v1/stand",
        "/api/v1/auth/request-code", WEBHOOK + "/", WEBHOOK + "?extra=1",
        WEBHOOK.replace("webhook", "%77ebhook"),
    ]
    for path in paths:
        assert send(url, "POST", path, WEBHOOK_BODY, webhook_headers)[0] == 404, path
    for path in (WEBHOOK, DRM, BANK, "/account", "/author/verification", "/health", "/api/v1/stand"):
        assert send(url, "GET", path)[0] == 404, path


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


@contextmanager
def origin(upstream_port):
    with subprocess.Popen(
        [
            sys.executable, str(ROOT / "tools" / "test-callback-origin.py"),
            "--upstream-port", str(upstream_port),
        ],
        stdout=subprocess.PIPE,
        text=True,
    ) as process:
        try:
            url = process.stdout.readline().strip()
            assert url.startswith("http://127.0.0.1:"), "Callback origin did not start"
            yield url
        finally:
            stop(process)


@contextmanager
def quick_tunnel(origin, send):
    with TemporaryDirectory(prefix="author-platform-callback-") as directory:
        log = Path(directory) / "cloudflared.log"
        with log.open("wb") as output, subprocess.Popen(
            [
                "cloudflared", "tunnel", "--no-autoupdate", "--metrics", "127.0.0.1:0",
                "--protocol", "http2", "--url", origin,
            ],
            stdout=output,
            stderr=subprocess.STDOUT,
        ) as process:
            try:
                failure = "tunnel hostname was not allocated"
                until = time.monotonic() + 35
                while time.monotonic() < until and process.poll() is None:
                    match = re.search(
                        r"https://[a-z0-9-]+\.trycloudflare\.com",
                        log.read_text(errors="replace"),
                    )
                    if match:
                        url = match[0]
                        try:
                            status, _ = send(url, "GET", "/")
                            if status == 404:
                                break
                            failure = f"HTTPS returned {status} while awaiting origin readiness"
                        except OSError as error:
                            failure = str(error)
                    time.sleep(0.5)
                else:
                    raise RuntimeError(f"Quick Tunnel did not serve the callback origin: {failure}")
                yield url
            finally:
                stop(process)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--quick-tunnel", action="store_true")
    parser.add_argument("--doh-url", help="HTTPS DNS resolver for the public request only")
    args = parser.parse_args()
    if args.doh_url and not args.quick_tunnel:
        parser.error("--doh-url requires --quick-tunnel")

    with server() as port, origin(port) as url:
        verify(request, url)
        assert request(url, "POST", "/" + WEBHOOK, WEBHOOK_BODY)[0] == 404
        result = {"loopback": "passed"}
        if args.quick_tunnel:
            send = partial(https_request, doh_url=args.doh_url)
            with quick_tunnel(url, send) as public_url:
                verify(send, public_url)
                result["externalHttps"] = "passed"
    print(json.dumps(result))


if __name__ == "__main__":
    main()
