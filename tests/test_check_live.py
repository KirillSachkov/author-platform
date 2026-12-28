"""The release check passes a working site and names what is broken for a visitor."""
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools/checks"))
import live  # noqa: E402
from live import check, settle  # noqa: E402

SHA = "a" * 40
SITE = {"/api/v1/stand": (200, json.dumps({"revision": SHA})),
        "/": (200, '<script src="/app.js?v=1"></script>Получить код Войти через Telegram'), "/app.js?v=1": (200, ""),
        "/courses": (200, "Курсы"), "/offers": (200, "Предложения"), "/club": (200, "Клуб"),
        "/courses/library": (401, "Войди"), "/author": (401, ""), "/courses/open": (200, "Первый урок")}


class LiveTest(unittest.TestCase):
    def check(self, extra=(), run=check, **changes):
        """An answer may be a list: one for each request, the last one stays."""
        site = {**SITE, **{path.replace("_", "/"): answer for path, answer in changes.items()}}

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                answer = site.get(self.path, (404, ""))
                if isinstance(answer, list):
                    answer = answer.pop(0) if len(answer) > 1 else answer[0]
                status, text = answer
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", text)
                self.end_headers()
                self.wfile.write(text.encode())

            def log_message(self, *_):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with redirect_stdout(io.StringIO()):
                return run(f"http://127.0.0.1:{server.server_port}", SHA, dict(extra))
        finally:
            server.shutdown()
            server.server_close()

    def test_working_site_passes(self):
        self.assertEqual(self.check({"/courses/open": "Первый урок"}), [])

    def test_each_breakage_is_named(self):
        for changes, extra, words in (({"_": (200, "<script src=\"/app.js?v=1\"></script>")}, {}, "Получить код"),
                                      ({"_author": (200, "Кабинет")}, {}, "/author"), ({"_club": (500, "")}, {}, "/club"),
                                      ({"_app.js?v=1": (404, "")}, {}, "/app.js"), ({}, {"/courses/open": "990 ₽"}, "990"),
                                      ({"_api_v1_stand": (200, json.dumps({"revision": "b" * 40}))}, {}, "bbbbbbbb"),
                                      ({"_offers": (302, "/club")}, {}, "переход"),
                                      ({"_": (200, "Получить код Войти через Telegram")}, {}, "ни скриптов"),
                                      ({"_api_v1_stand": (502, "")}, {}, "неизвестна")):
            with self.subTest(words):
                wrong = self.check(extra, **changes)
                self.assertEqual(len(wrong), 1, wrong)
                self.assertIn(words, wrong[0])

    def test_one_lost_answer_is_not_a_broken_release(self):
        def patient(*args):
            return settle(*args, pause=0)
        self.assertEqual(self.check(run=patient, _club=[(502, ""), (200, "Клуб")]), [])
        self.assertEqual(len(self.check(run=patient, _club=(502, ""))), 1)

    def test_slow_page_is_named_and_passes(self):
        limit, live.SLOW_SECONDS = live.SLOW_SECONDS, 0
        try:
            self.assertEqual(self.check(), [])
        finally:
            live.SLOW_SECONDS = limit


if __name__ == "__main__":
    unittest.main()
