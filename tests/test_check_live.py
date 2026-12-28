"""The release check passes a working site and names what is broken for a visitor."""
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "tools/checks"), str(Path(__file__).resolve().parents[1])]
import live  # noqa: E402
from live import check, settle  # noqa: E402

SHA = "a" * 40
SITE = {"/api/v1/stand": (200, json.dumps({"revision": SHA})),
        "/": (200, '<script src="/app.js?v=1"></script>Получить код Войти через Telegram'), "/app.js?v=1": (200, ""),
        "/courses": (200, "Курсы"), "/offers": (200, "Предложения"), "/club": (200, "Клуб"),
        "/courses/library": (401, "Войди"), "/author": (401, "")}
NUMBER = "00000000-0000-4000-8000-00000000000"
OFFER, OPEN, CLOSED = f"/offers/{NUMBER}1", f"/lessons/{NUMBER}2", f"/lessons/{NUMBER}3"
# The offer page writes a price the way Intl does: with non-breaking spaces.
OPEN_SITE = {OFFER: (200, '<a class="v4">Оплатить · 9\u00a0900\u00a0₽</a>'), OPEN: (200, "<h1>Первый урок &amp; план</h1>")}
CLOSED_SITE = {"/offers": (200, "Предложения Доступных предложений пока нет."), "/club": (200, "Клуб Набор закрыт"), CLOSED: (401, "")}
SELLING = {"offer": {"path": OFFER, "price": "9 900 ₽"}, "lesson": {"path": OPEN, "text": "Первый урок & план"}}
SHUT = {"offer": "closed", "lesson": {"closed": CLOSED}}
# A published club tariff stays in the list as a card with the label of the mode and without a price.
WAITING_SITE = {"/offers": (200, "Предложения <b>Клуб на месяц</b><span>Лист ожидания</span>"), CLOSED: (401, ""),
                "/club": (200, '<h1>Клуб</h1><h2>Лист ожидания</h2><a href="/account">Войти, чтобы записаться</a>')}
WAITING = {**SHUT, "offer": "waitlist"}


class LiveTest(unittest.TestCase):
    def check(self, expected=None, run=check, pages=(), **changes):
        """An answer may be a list: one for each request, the last one stays."""
        site = {**SITE, **dict(pages), **{path.replace("_", "/"): answer for path, answer in changes.items()}}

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
        threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        try:
            with redirect_stdout(io.StringIO()):
                return run(f"http://127.0.0.1:{server.server_port}", SHA, expected)
        finally:
            server.shutdown()
            server.server_close()

    def test_working_site_passes(self):
        self.assertEqual(self.check(), [])
        self.assertEqual(self.check(SELLING, pages=OPEN_SITE), [])
        self.assertEqual(self.check(SHUT, pages=CLOSED_SITE), [])
        self.assertEqual(self.check(SHUT, pages={**CLOSED_SITE, "/offers": (200, "Предложения <b>Клуб на месяц</b><span>Набор закрыт</span>")}), [])
        self.assertEqual(self.check(WAITING, pages=WAITING_SITE), [])

    def test_site_that_differs_from_the_private_file_is_an_error_with_a_hint(self):
        cases = {"another price": (SELLING, {**OPEN_SITE, OFFER: (200, "Оплатить · 19\u00a0900\u00a0₽")}, [OFFER, "Оплатить · 9 900 ₽", "На кнопке 19 900 ₽", '"price"']),
                 "sales closed": (SELLING, {**OPEN_SITE, **CLOSED_SITE, OFFER: (404, "")}, [OFFER, "404", '"offer": "closed"']),
                 "waitlist instead of sales": (SELLING, {**OPEN_SITE, **WAITING_SITE, OFFER: (200, "Участие в клубе Лист ожидания")},
                                               [OFFER, "Оплатить · 9 900 ₽", '"offer": "waitlist"']),
                 "another offer on sale": (SELLING, {**OPEN_SITE, OFFER: (404, ""), "/offers": (200, "Предложения Курс 990 ₽"), "/club": CLOSED_SITE["/club"]},
                                           [OFFER, "404", '"offer": {"path":']),
                 "lesson closed": (SELLING, {**OPEN_SITE, OPEN: (401, "")}, [OPEN, "401 вместо 200", '"lesson": {"closed":']),
                 "another lesson": (SELLING, {**OPEN_SITE, OPEN: (200, "Второй урок")}, [OPEN, "Первый урок", '"text"']),
                 "offer appeared": (SHUT, {**CLOSED_SITE, "/offers": (200, "Предложения <b>Курс</b> 9\u00a0900\u00a0₽")}, ["/offers", "9 900 ₽", '"offer": {"path":']),
                 "waitlist opened": (SHUT, {**CLOSED_SITE, **WAITING_SITE}, ["/club", "Набор закрыт", '"offer": "waitlist"']),
                 "waitlist closed": (WAITING, {**WAITING_SITE, **CLOSED_SITE}, ["/club", "Лист ожидания", '"offer": "closed"']),
                 "club opened": (SHUT, {**CLOSED_SITE, "/club": (200, "Клуб Набор открыт")}, ["/club", "Набор закрыт", '"offer": {"path":']),
                 "window opened": (WAITING, {**WAITING_SITE, "/club": (200, "Клуб 990 ₽")}, ["/club", "Лист ожидания", '"offer": {"path":']),
                 "lesson opened": (SHUT, {**CLOSED_SITE, CLOSED: (200, "Урок")}, [CLOSED, "200 вместо 401", '"lesson": {"path":']),
                 "lesson removed": (SHUT, {**CLOSED_SITE, CLOSED: (404, "")}, [CLOSED, "404 вместо 401", "другой закрытый"])}
        for name, (expected, pages, words) in cases.items():
            with self.subTest(name):
                wrong = self.check(expected, pages=pages)
                self.assertEqual(len(wrong), 1, wrong)
                for word in words:
                    self.assertIn(word, wrong[0])

    def test_broken_page_does_not_advise_to_change_the_private_file(self):
        wrong = self.check(SHUT, pages={**CLOSED_SITE, "/offers": (500, "")})
        self.assertEqual(wrong, ["/offers: ответ 500 вместо 200"])
        # The state of the sales is told by both pages: without one of them no form can be named.
        wrong = self.check(SHUT, pages={**CLOSED_SITE, "/offers": (500, ""), "/club": WAITING_SITE["/club"]})
        self.assertEqual(wrong, ["/offers: ответ 500 вместо 200", "/club: нет текста «Набор закрыт»"])

    def test_each_breakage_is_named(self):
        for changes, words in (({"_": (200, "<script src=\"/app.js?v=1\"></script>")}, "Получить код"),
                                      ({"_author": (200, "Кабинет")}, "/author"), ({"_club": (500, "")}, "/club"),
                                      ({"_app.js?v=1": (404, "")}, "/app.js"),
                                      ({"_api_v1_stand": (200, json.dumps({"revision": "b" * 40}))}, "bbbbbbbb"),
                                      ({"_offers": (302, "/club")}, "переход"),
                                      ({"_": (200, "Получить код Войти через Telegram")}, "ни скриптов"),
                                      ({"_api_v1_stand": (502, "")}, "неизвестна")):
            with self.subTest(words):
                wrong = self.check(**changes)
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


class CommandTest(unittest.TestCase):
    """The whole command. The site and the server are replaced, the private file is real."""

    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.file = self.home / ".config/author-platform/live-check.json"
        self.file.parent.mkdir(parents=True)
        self.enterContext(mock.patch.dict(os.environ, HOME=str(self.home)))
        self.enterContext(mock.patch("tools.deploy.read_settings", return_value={"origin": "https://example.test"}))
        self.site = self.enterContext(mock.patch("live.settle", return_value=[]))
        self.enterContext(mock.patch("live.PAUSE_SECONDS", 0))
        self.host = self.enterContext(mock.patch("tools.deploy.host_facts", side_effect=lambda _: self.server()))

    def write(self, value, mode=0o600):
        self.file.write_text(value if isinstance(value, str) else json.dumps(value))
        self.file.chmod(mode)

    def command(self, *args):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            try:
                live.main([SHA, *args])
            except SystemExit as error:
                self.assertNotIn(error.code, (None, 0))
                return 1, out.getvalue() + str(error.code)
        return 0, out.getvalue()

    def test_release_cannot_pass_without_the_private_file(self):
        for value, words in ((None, ["live-check.json", '"offer": {"path":', '"offer": "closed"', '"offer": "waitlist"', '"lesson": {"path":', '"lesson": {"closed":']),
                             ({"lesson": SHUT["lesson"]}, ['"offer": {"path":', '"offer": "closed"']),
                             ({"offer": "closed"}, ['"lesson": {"path":', '"lesson": {"closed":'])):
            with self.subTest(value=value):
                if value is not None:
                    self.write(value)
                code, text = self.command()
                self.assertEqual(code, 1)
                for word in words:
                    self.assertIn(word, text)
        self.site.assert_not_called()

    def test_private_file_is_read_strictly(self):
        for value in ([], "{", "null", {**SHUT, "/club": "Клуб"}, {**SHUT, "offer": "open"}, {**SHUT, "offer": {"path": OFFER}},
                      {**SHUT, "offer": {**SELLING["offer"], "note": ""}}, {**SHUT, "offer": {"path": "/club", "price": "990 ₽"}},
                      {**SHUT, "offer": {"path": OFFER, "price": "990"}}, {**SHUT, "offer": {"path": OFFER, "price": 990}},
                      {**SHUT, "lesson": "closed"}, {**SHUT, "lesson": {"closed": "https://example.com" + CLOSED}},
                      {**SHUT, "lesson": {"closed": CLOSED, "text": "Урок"}}, {**SHUT, "lesson": {"path": OPEN, "text": " "}}):
            with self.subTest(value=value):
                self.write(value)
                self.assertEqual(self.command()[0], 1)
        self.write(SHUT, 0o644)
        self.assertIn("0600", self.command()[1])
        self.site.assert_not_called()

    def test_every_state_of_the_site_can_be_written_down(self):
        inside = {"path": f"/courses/{NUMBER}4{OPEN}", "text": "Первый урок"}
        for value in (SHUT, SELLING, WAITING, {**SHUT, "lesson": inside}, {**SELLING, "offer": {"path": OFFER, "price": "1\u00a0234,50\u00a0₽"}}):
            with self.subTest(value=value):
                self.write(value)
                self.assertEqual(self.command()[0], 0)
                self.assertEqual(self.site.call_args.args, ("https://example.test", SHA, value))

    @staticmethod
    def server(busy=False, **changes):
        """What the host reports. A change of None takes the service away."""
        services = {name: dict(revision=SHA, running=True, restarting=False, health="healthy" if name == "api" else None,
                               started="2026-01-01T00:00:00Z", answer=200, working=True if name == "worker" else None)
                    for name in ("api", "web", "worker", "telegram", "bridge")}
        for name, change in changes.items():
            services[name] = change and {**services[name], **change}
        return dict(busy=busy, services={name: value for name, value in services.items() if value})

    def test_broken_service_is_an_error_of_the_release(self):
        self.write(SHUT)
        for change, words in ((dict(worker=dict(running=False)), "worker: остановлен"),
                              (dict(telegram=dict(restarting=True)), "telegram: перезапускается"),
                              (dict(worker=dict(health="unhealthy")), "worker: нездоров"),
                              (dict(telegram=dict(health="starting")), "telegram: ещё запускается"),
                              (dict(telegram=dict(revision="b" * 40)), "telegram: версия bbbbbbbb, нужна aaaaaaaa"),
                              (dict(bridge=dict(revision=None)), "bridge: версия неизвестна, нужна aaaaaaaa"),
                              (dict(telegram=dict(answer=503)), "telegram: проверка здоровья ответила 503"),
                              (dict(telegram=dict(answer=None)), "telegram: проверка здоровья не ответила"),
                              (dict(worker=dict(working=False)), "worker: не обращается к базе"),
                              (dict(worker=dict(working=None)), "worker: не удалось проверить, обращается ли он к базе"),
                              (dict(worker=None), "worker: нет контейнера"), (dict(busy=True), "идёт выпуск")):
            with self.subTest(words):
                self.host.side_effect = lambda _, change=change: self.server(**change)
                code, text = self.command()
                self.assertEqual(code, 1)
                self.assertEqual(text.count("Ошибка: "), 1, text)
                self.assertIn(words, text)
                self.assertNotIn("работает для гостя", text)

    def test_crash_loop_between_two_looks_is_an_error(self):
        self.write(SHUT)
        looks = iter([self.server(), *[self.server(telegram=dict(started="2026-01-01T00:00:09Z"))] * 9])
        self.host.side_effect = lambda _: next(looks)
        code, text = self.command()
        self.assertEqual(code, 1)
        self.assertIn("telegram: перезапускается", text)

    def test_service_that_becomes_healthy_passes(self):
        self.write(SHUT)
        looks = iter([self.server(telegram=dict(health="starting", answer=None))] * 3 + [self.server()] * 2)
        self.host.side_effect = lambda _: next(looks)
        self.assertEqual(self.command()[0], 0)

    def test_service_that_never_stays_healthy_is_an_error(self):
        self.write(SHUT)
        looks = iter([self.server(worker=dict(health="unhealthy")), self.server()] * live.LOOKS)
        self.host.side_effect = lambda _: next(looks)
        code, text = self.command()
        self.assertEqual(code, 1)
        self.assertIn("worker: нездоров", text)

    def test_unreachable_server_does_not_hide_what_is_wrong_with_the_pages(self):
        self.write(SHUT)
        self.site.return_value = ["/club: ответ 502 вместо 200"]
        self.host.side_effect = SystemExit("Не удалось прочитать состояние")
        code, text = self.command()
        self.assertEqual(code, 1)
        self.assertIn("/club: ответ 502", text)
        self.assertIn("Не удалось прочитать состояние", text)

    def test_local_stand_needs_neither_the_private_file_nor_the_server(self):
        code, text = self.command("--url", "http://127.0.0.1:1")
        self.assertEqual(code, 0)
        self.assertIn("не проверены", text)
        self.assertEqual(self.site.call_args.args, ("http://127.0.0.1:1", SHA, None))
        self.host.assert_not_called()


if __name__ == "__main__":
    unittest.main()
