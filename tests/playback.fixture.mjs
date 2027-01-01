import { json, readJson, startWebFixture } from "./web-auth.fixture.ts";

export async function videoLesson(t) {
  const [lesson, block, recording, visitId] = Array.from({ length: 4 }, () =>
    crypto.randomUUID(),
  );
  const path = "/lessons/" + lesson;
  const api = "/api/v1" + path;
  const state = { permits: 0, saved: [] };
  const web = await startWebFixture(async (req, res) => {
    if (req.url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "member@example.test",
        author: false,
        mine: 0,
        courses: [],
        club: { lifetime: true, expires: null, previous: null },
        lives: false,
        navigator: false,
      });
    if (req.url === api)
      return json(res, 200, {
        author: false,
        completed: false,
        deferPlayback: true,
        material: {
          id: lesson,
          title: "Запись",
          blocks: [
            {
              id: block,
              version: 1,
              body: { kind: "video", text: "Урок" },
              alternatives: [],
            },
          ],
        },
      });
    if (req.url === api + "/playback/" + block) {
      state.permits++;
      return json(res, 200, {
        recording,
        embed: "https://kinescope.io/embed/example",
        drm: { auth: { token: "synthetic" } },
        seconds: 30,
      });
    }
    if (req.url === api + "/progress") {
      const body = await readJson(req);
      if (body.visit) return json(res, 200, { visitId });
      state.saved.push(body.seconds);
      return json(res, 200, {});
    }
    return json(res, 404, {});
  });
  t.after(web.close);
  return { url: web.url + path, state };
}

// A ready iframe can require a gesture inside its own document.
export function gesturePlayer(resume = true, interrupted = false, aborted = false) {
  window.Kinescope = {
    IframePlayer: {
      async create(target, options) {
        if (options.playlist[0].drm.auth.token !== "synthetic")
          throw Error("missing permit");
        if (
          options.ui.controls === false ||
          options.ui.mainPlayButton === false
        )
          throw Error("missing player controls");
        const frame = document.createElement("iframe");
        target.replaceWith(frame);
        const button = frame.contentDocument.createElement("button");
        frame.contentDocument.body.append(button);
        let at = 0;
        const handlers = {};
        button.onclick = () => {
          for (const fn of handlers.play) fn();
          for (const fn of handlers.time) fn({ data: { currentTime: at + 5 } });
        };
        return {
          Events: { Play: "play", TimeUpdate: "time", Pause: "pause" },
          on(name, fn) {
            (handlers[name] ??= []).push(fn);
          },
          async destroy() {
            frame.remove();
          },
          async seekTo(seconds) {
            if (!resume) throw Error("not seekable yet");
            at = seconds;
          },
          async getCurrentTime() {
            return at;
          },
          async play() {
            if (interrupted) {
              for (const fn of handlers.play) fn();
              for (const fn of handlers.pause) fn();
              button.textContent = "Продолжить";
              throw new DOMException("Playback interrupted", "AbortError");
            }
            button.textContent = "Начать с " + at;
            if (aborted) throw new DOMException("Playback interrupted", "AbortError");
            throw new DOMException("User gesture required", "NotAllowedError");
          },
        };
      },
    },
  };
}
