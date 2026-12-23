"""Forward only test provider callbacks to a local HTTP or HTTPS handler."""

import argparse
import http.client
import re
import ssl
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


CALLBACKS = {
    "/integrations/kinescope/v1/webhook",
    "/integrations/kinescope/v1/authorize",
    "/billing/tbank/notification",
    "/integrations/payments/prodamus",
}
LOOPBACK = "127.0.0.1"
MAX_BODY = 1024 * 1024
TIMEOUT_SECONDS = 3


class CallbackHandler(BaseHTTPRequestHandler):
    timeout = TIMEOUT_SECONDS

    def log_message(self, format, *args):
        pass

    def parse_request(self):
        if not super().parse_request():
            return False
        # BaseHTTPRequestHandler normalizes leading slashes in self.path.
        target = self.requestline.split()[1]
        if self.command != "POST" or target not in CALLBACKS:
            self.send_error(404)
            return False
        return True

    def do_POST(self):
        lengths = self.headers.get_all("Content-Length", [])
        if (
            self.headers.get("Transfer-Encoding") is not None
            or len(lengths) != 1
            or re.fullmatch(r"[0-9]{1,7}", lengths[0]) is None
        ):
            self.send_error(400)
            return
        length = int(lengths[0])
        if length > MAX_BODY:
            self.send_error(413)
            return

        headers = {}
        for name in ("Authorization", "Content-Type", "Sign"):
            if name == "Sign" and self.path != "/integrations/payments/prodamus":
                continue
            values = self.headers.get_all(name, [])
            if len(values) > 1:
                self.send_error(400)
                return
            if values:
                headers[name] = values[0]

        try:
            body = self.rfile.read(length)
        except TimeoutError:
            self.send_error(408)
            return
        if len(body) != length:
            self.send_error(400)
            return

        upstream = self.server.connect_upstream()
        try:
            upstream.request("POST", self.path, body=body, headers=headers)
            response = upstream.getresponse()
            if 300 <= response.status < 400:
                self.send_error(502)
                return
            result = response.read(MAX_BODY + 1)
            if len(result) > MAX_BODY:
                self.send_error(502)
                return
        except (OSError, http.client.HTTPException):
            self.send_error(502)
            return
        finally:
            upstream.close()

        self.send_response(response.status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(result)))
        for name in ("Content-Type", "WWW-Authenticate"):
            value = response.getheader(name)
            if value is not None:
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=0)
    upstream = parser.add_mutually_exclusive_group(required=True)
    upstream.add_argument("--upstream-port", type=int, help="HTTP port on 127.0.0.1")
    upstream.add_argument("--upstream-url", help="HTTPS origin on 127.0.0.1 with an explicit port")
    parser.add_argument("--upstream-ca", help="PEM certificate for the HTTPS upstream")
    args = parser.parse_args()

    if args.upstream_url is not None:
        match = re.fullmatch(r"https://127\.0\.0\.1:([0-9]{1,5})/?", args.upstream_url)
        if match is None or not args.upstream_ca:
            parser.error("--upstream-url requires a loopback HTTPS URL and --upstream-ca")
        upstream_port = int(match[1])
        try:
            tls = ssl.create_default_context(cafile=args.upstream_ca)
        except OSError:
            parser.error("--upstream-ca must be a readable PEM certificate")
        connect_upstream = partial(http.client.HTTPSConnection, context=tls)
    else:
        if args.upstream_ca is not None:
            parser.error("--upstream-ca requires --upstream-url")
        upstream_port = args.upstream_port
        connect_upstream = http.client.HTTPConnection

    if not 1 <= upstream_port <= 65535:
        parser.error("upstream port must be between 1 and 65535")
    if not 0 <= args.port <= 65535 or args.port == upstream_port:
        parser.error("--port must be between 0 and 65535 and differ from the upstream port")

    with ThreadingHTTPServer((LOOPBACK, args.port), CallbackHandler) as listener:
        listener.connect_upstream = partial(
            connect_upstream, LOOPBACK, upstream_port, timeout=TIMEOUT_SECONDS
        )
        print(f"http://{LOOPBACK}:{listener.server_port}", flush=True)
        listener.serve_forever()


if __name__ == "__main__":
    main()
