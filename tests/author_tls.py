"""A disposable loopback TLS terminator for the public author-client endpoint."""

from contextlib import contextmanager, asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from cabinet_fixture import web

ENDPOINT = "/api/v1/delegation/endpoint"
INVOKE = "/api/v1/delegation/invoke"


class Endpoint(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send(self, code, body, redirect=None):
        self.send_response(code)
        if redirect:
            self.send_header("Location", redirect)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def upstream(self, body=None, headers=None):
        request = Request(web + self.path, data=body, headers=headers or {})
        try:
            response = urlopen(request, timeout=60)
        except HTTPError as exc:
            response = exc
        with response:
            assert not response.headers.get("set-cookie")
            return response.status, response.read()

    def do_GET(self):
        if self.path != ENDPOINT or self.headers.get("authorization"):
            self.server.invalid = True
            return self.send(400, b"{}")
        code, raw = self.upstream()
        if self.server.mode == "redirect":
            return self.send(307, b"{}", INVOKE)
        if self.server.mode in ("other", "live"):
            data = json.loads(raw)
            if self.server.mode == "other":
                data["installation"] = str(uuid4())
            else:
                data["environment"] = "live"
            raw = json.dumps(data).encode()
        self.send(code, raw)

    def do_POST(self):
        self.server.calls += 1
        if (
            self.path != INVOKE
            or self.headers.get("cookie")
            or not self.headers.get("authorization", "").startswith("Bearer remote-")
        ):
            self.server.invalid = True
            return self.send(400, b"{}")
        if self.server.mode == "redirect_command":
            return self.send(307, b"{}", ENDPOINT)
        body = self.rfile.read(int(self.headers["content-length"]))
        headers = {"Content-Type": "application/json", "Authorization": self.headers["authorization"]}
        # A client of an earlier release says nothing about the terms of the club it can read.
        if plans := self.server.mode != "earlier" and self.headers.get("x-club-plans"):
            headers["X-Club-Plans"] = plans
        result = self.upstream(body, headers)
        if self.server.mode == "lost":
            return self.send(200, b"{")
        if self.server.mode == "other_reply":
            data = json.loads(result[1])
            data["installation"] = str(uuid4())
            return self.send(result[0], json.dumps(data).encode())
        self.send(*result)


@contextmanager
def installation_server():
    assert web.startswith("http://127.0.0.1:")
    with TemporaryDirectory() as temp:
        directory = Path(temp)
        cert = directory / "ca.pem"
        key = directory / "private.pem"
        conf = directory / "test.cnf"
        conf.write_text("""[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
[dn]
CN=127.0.0.1
[ext]
subjectAltName=IP:127.0.0.1
basicConstraints=critical,CA:TRUE
keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign
""")
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-keyout",
                key,
                "-out",
                cert,
                "-days",
                "1",
                "-config",
                conf,
            ],
            check=True,
            capture_output=True,
        )
        srv = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
        srv.mode = "normal"
        srv.calls = 0
        srv.invalid = False
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        srv.socket = tls.wrap_socket(srv.socket, server_side=True)
        thread = Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            # There is no Docker command or stand controller on this client's PATH.
            tools = directory / "bin"
            tools.mkdir()
            for exe in ["node", "dirname"]:
                (tools / exe).symlink_to(shutil.which(exe))
            srv.directory = directory
            srv.origin = "https://127.0.0.1:" + str(srv.server_address[1])
            srv.client_env = {"NODE_EXTRA_CA_CERTS": str(cert), "PATH": str(tools)}
            yield srv
            assert not srv.invalid
        finally:
            srv.shutdown()
            srv.server_close()
            thread.join(5)


def setup(srv, identity, client, environment="test", rotate=False):
    home = srv.directory / client
    mode = "rotate-remote" if rotate else "setup-remote"
    result = subprocess.run(
        ["./author-mcp", mode, environment, srv.origin, identity["installation"]],
        env={**os.environ, **srv.client_env, "XDG_CONFIG_HOME": str(home)},
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


@asynccontextmanager
async def connect(srv, client, environment="test", trusted=True):
    env = {**srv.client_env, "XDG_CONFIG_HOME": str(srv.directory / client)}
    if not trusted:
        env.pop("NODE_EXTRA_CA_CERTS")
    params = StdioServerParameters(command="./author-mcp", args=["serve", environment], env=env)
    with (srv.directory / "client.log").open("a") as log:
        async with stdio_client(params, errlog=log) as pair:
            async with ClientSession(*pair) as session:
                await session.initialize()
                yield session
