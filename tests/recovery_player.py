"""Controlled media origin keyed by the restored provider URL and licence callback."""
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
from threading import Thread
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def play(web, playback, external, clip, proof):
    # The provider owns these bytes separately from the recovered database and object store.
    media_path = "/embed/" + external
    assert urlsplit(playback["embed"]).hostname == "kinescope.io"
    path = urlsplit(playback["embed"]).path
    licence = Request(web + "/integrations/kinescope/v1/authorize",
                      data=json.dumps(dict(id=external, type="vod", token=playback["drm"]["auth"]["token"])).encode(),
                      headers={"Content-Type":"application/json",
                               "Authorization":"Basic " + base64.b64encode(b"synthetic:playback").decode()})

    class Origin(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != media_path or not self.server.original_available:
                self.send_error(404)
                return
            try:
                with urlopen(licence, timeout=5) as result:
                    assert result.status == 200
            except HTTPError as error:
                self.send_error(error.code)
                return
            self.send_response(200)
            self.send_header("Content-Type", "video/webm")
            self.send_header("Content-Length", str(len(clip)))
            self.end_headers()
            self.wfile.write(clip)

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Origin) as server:
        server.original_available = True
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        local = "http://127.0.0.1:" + str(server.server_port) + path
        try:
            with urlopen(local, timeout=10) as media:
                assert media.read() == clip
            if proof:
                session = subprocess.check_output(["agent-browser", "session", "id", "--scope",
                                                   "worktree", "--prefix", "issue43-player"], text=True).strip()
                browser = ["agent-browser", "--namespace", "kirill-agents", "--session", session]
                def command(*args):
                    return subprocess.check_output(browser + list(args), text=True).strip()
                try:
                    command("open", local)
                    command("eval", "(async()=>{const v=document.querySelector('video');v.muted=true;v.currentTime=0;await v.play();return true})()")
                    command("wait", "--fn", "document.querySelector('video')?.currentTime > 0.4")
                    frame = json.loads(command("eval", "(()=>{const v=document.querySelector('video');v.pause();return {width:v.videoWidth,height:v.videoHeight,seconds:v.currentTime}})()"))
                    assert frame["width"] == 96 and frame["height"] == 64 and frame["seconds"] > .4
                    Path(proof, "decoded-frame.json").write_text(json.dumps(frame))
                    command("screenshot", str(Path(proof, "restored-player.png")))
                finally:
                    command("close")
            server.original_available = False
            try:
                urlopen(local, timeout=5)
            except HTTPError as error:
                assert error.code == 404
            else:
                raise AssertionError("Утраченный оригинал доступен")
        finally:
            server.shutdown()
            thread.join()
