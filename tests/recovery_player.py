"""Exercise the restored lesson client against an isolated SDK and media origin."""
import base64
import hashlib
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

SDK = """
window.Kinescope = { IframePlayer: { async create(target, options) {
  const frame = document.createElement('iframe');
  const source = new URL(options.url);
  source.searchParams.set('token', options.playlist[0].drm.auth.token);
  frame.src = source.href;
  frame.width = options.size.width;
  frame.height = options.size.height;
  target.replaceChildren(frame);
  const toggle = document.createElement('button');
  toggle.textContent = 'Запустить видео';
  target.append(toggle);
  toggle.onclick = () => frame.contentWindow.postMessage('toggle', source.origin);
  const events = {};
  let position = 0;
  window.addEventListener('message', ({ origin, source: sender, data }) => {
    if (origin !== source.origin || sender !== frame.contentWindow) return;
    position = data.seconds;
    frame.dataset.decoded = JSON.stringify(data);
    events[data.event]?.({ data: { currentTime: position } });
  });
  return {
    Events: { Play:'play', TimeUpdate:'timeupdate', Pause:'pause', Ended:'ended' },
    on(event, handler) { events[event] = handler; },
    getCurrentTime: async () => position, getDuration: async () => position
  };
} } };
""".encode()

FRAME = b"""<!doctype html><video controls playsinline muted></video><script>
const video = document.querySelector('video');
for (const event of ['loadeddata','play','timeupdate','pause','ended']) {
  video.addEventListener(event, () => parent.postMessage({
    event, seconds: video.currentTime, width: video.videoWidth, height: video.videoHeight
  }, new URL(document.referrer).origin));
}
window.addEventListener('message', event => {
  if (event.source === parent && event.data === 'toggle') {
    if (video.paused) video.play(); else video.pause();
  }
});
video.src = '/media' + location.search;
</script>"""



def play(web, lesson, block, buyer, playback, external, clip, proof):
    media_path = "/embed/" + external
    assert playback["embed"] == "https://kinescope.io" + media_path

    class Origin(BaseHTTPRequestHandler):
        def do_GET(self):
            route = urlsplit(self.path)
            if self.headers["Host"] == "player.kinescope.io" and route.path == "/latest/iframe.player.js":
                self.reply("application/javascript", SDK)
                return
            if self.headers["Host"] == "kinescope.io" and route.path == media_path:
                self.reply("text/html; charset=utf-8", FRAME)
                return
            if self.headers["Host"] != "kinescope.io" or route.path != "/media" or not self.server.available:
                self.send_error(404)
                return
            token = parse_qs(route.query).get("token", [None])[0]
            licence = Request(web + "/integrations/kinescope/v1/authorize",
                              data=json.dumps(dict(id=external, type="vod", token=token)).encode(),
                              headers={"Content-Type": "application/json", "Authorization": "Basic " +
                                       base64.b64encode(b"synthetic:playback").decode()})
            try:
                with urlopen(licence, timeout=5) as result:
                    assert result.status == 200
            except HTTPError as error:
                self.send_error(error.code)
                return
            self.reply("video/webm", clip)

        def reply(self, content_type, data):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    with tempfile.TemporaryDirectory() as private, ThreadingHTTPServer(("127.0.0.1", 0), Origin) as server:
        def openssl(*args, data=None):
            return subprocess.check_output(["openssl", *args], cwd=private, input=data, stderr=subprocess.DEVNULL)

        openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=kinescope.io",
                "-addext", "subjectAltName=DNS:kinescope.io,DNS:player.kinescope.io,IP:127.0.0.1",
                "-keyout", "key.pem", "-out", "cert.pem", "-days", "1")
        cert = Path(private, "cert.pem")
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, Path(private, "key.pem"))
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        server.available = True
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            query = urlencode({"token": playback["drm"]["auth"]["token"]})
            media = Request(f"https://127.0.0.1:{server.server_port}/media?{query}",
                            headers={"Host": "kinescope.io"})
            trust = ssl.create_default_context(cafile=cert)
            with urlopen(media, context=trust, timeout=5) as response:
                assert response.read() == clip
            if proof:
                session = subprocess.check_output(["agent-browser", "session", "id", "--scope", "worktree",
                                                   "--prefix", "recovery-player"], text=True).strip()
                def browser(*args):
                    return subprocess.check_output(["agent-browser", "--namespace", "kirill-agents",
                                                    "--session", session, *args], text=True).strip()
                public = openssl("x509", "-pubkey", "-noout", "-in", "cert.pem")
                pin = base64.b64encode(hashlib.sha256(openssl("pkey", "-pubin", "-outform", "DER", data=public)).digest()).decode()
                flags = (f"--host-resolver-rules=MAP *kinescope.io 127.0.0.1:{server.server_port},"
                         f"--ignore-certificate-errors-spki-list={pin},--no-proxy-server")
                try:
                    browser("--args", flags, "open", web)
                    for cookie in SimpleCookie(buyer).values():
                        browser("cookies", "set", cookie.key, cookie.value, "--url", web, "--http-only")
                    browser("open", web + "/" + lesson)
                    browser("wait", "[data-completed]")
                    frame = f'#video-{block} iframe'
                    browser("wait", frame)
                    decoded = f"JSON.parse(document.querySelector('{frame}').dataset.decoded || 'null')"
                    browser("wait", "--fn", f"{decoded}?.width > 0")
                    before = json.loads(browser("eval", decoded))["seconds"]
                    browser("click", f'#video-{block} [data-player] button')
                    browser("wait", "--fn", f"{decoded}?.seconds > {before} + 0.4")
                    result = json.loads(browser("eval", decoded))
                    assert result["width"] == 96 and result["height"] == 64 and result["seconds"] > before + .4
                    result.update(startSeconds=before, lesson=lesson, block=block, recording=playback["recording"])
                    Path(proof, "decoded-frame.json").write_text(json.dumps(result))
                    browser("screenshot", str(Path(proof, "restored-player.png")))
                finally:
                    browser("close")
            server.available = False
            try:
                urlopen(media, context=trust, timeout=5)
            except HTTPError as error:
                assert error.code == 404
            else:
                raise AssertionError("Утраченный оригинал доступен")
        finally:
            server.shutdown()
            thread.join()
