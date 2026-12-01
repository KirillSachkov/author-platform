import type { Kinescope } from "@kinescope/player-iframe-api-loader/types/index.js";
import {
  playbackReply,
  visitReply,
} from "../../packages/contracts/learning.js";

function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
let loading: Promise<Kinescope.IframePlayer> | undefined;
function sdk() {
  return (loading ??= new Promise<Kinescope.IframePlayer>((resolve, reject) => {
    const script = document.createElement("script");
    const deadline = setTimeout(() => reject(new Error("sdk_timeout")), 20000);
    script.src = "https://player.kinescope.io/latest/iframe.player.js";
    script.onload = () => {
      clearTimeout(deadline);
      const api = window.Kinescope?.IframePlayer;
      if (api) resolve(api);
      else reject(new Error("sdk_missing"));
    };
    script.onerror = () => {
      clearTimeout(deadline);
      reject(new Error("sdk_unavailable"));
    };
    document.head.append(script);
  }));
}
const progress = "/api/v1" + location.pathname + "/progress";
async function save(body: object) {
  const result = await fetch(progress, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  });
  if (!result.ok)
    throw new Error(
      result.status === 409 ? "visit_changed" : "progress_unavailable",
    );
  return result;
}
const completion =
  document.querySelector<HTMLButtonElement>("[data-completed]");
completion?.addEventListener("click", () => {
  const next = completion.dataset.completed !== "true";
  completion.disabled = true;
  save({ completed: next })
    .then(() => {
      completion.dataset.completed = String(next);
      completion.setAttribute("aria-pressed", String(next));
      completion.classList.toggle("on", next);
      const label = completion.querySelector("[data-label]");
      if (label) label.textContent = next ? "Изучено" : "Отметить изученным";
      return refreshProgramme();
    })
    .catch(() => {
      notify("Не удалось сохранить отметку. Повтори попытку.");
    })
    .finally(() => {
      completion.disabled = false;
    });
});
// The server recounts the programme; its visible parts are taken from a fresh page.
async function refreshProgramme() {
  if (!document.querySelector(".pgm,.pch,#programme-sheet")) return;
  const reply = await fetch(location.href);
  if (!reply.ok) return;
  const fresh = new DOMParser().parseFromString(
    await reply.text(),
    "text/html",
  );
  for (const selector of [".pch .mono", "#programme-sheet .shd .mono"]) {
    const from = fresh.querySelector(selector);
    const to = document.querySelector(selector);
    if (from && to) to.textContent = from.textContent;
  }
  const width =
    fresh.querySelector<HTMLElement>(".pch .bar > span")?.style.width;
  const bar = document.querySelector<HTMLElement>(".pch .bar > span");
  if (bar && width) bar.style.width = width;
  for (const selector of [".pgm", "#programme-sheet .prog"]) {
    const before = document.querySelectorAll(selector + " .stc");
    fresh.querySelectorAll(selector + " .stc").forEach((state, i) => {
      before[i]?.replaceChildren(...state.childNodes);
    });
  }
}
async function mount(section: HTMLElement, visitId: string | null) {
  const target = section.querySelector<HTMLElement>("[data-player]");
  const message = section.querySelector<HTMLElement>("[data-player-status]");
  const block = section.dataset.block;
  if (!target || !message || !block) return;
  const facade = section.querySelector<HTMLElement>("[data-video-cover]");
  const failure = section.querySelector<HTMLElement>("[data-video-error]");
  const frame = section.querySelector<HTMLElement>(".video");
  function fail(text: string) {
    if (frame) frame.hidden = true;
    if (failure) failure.hidden = false;
    const title = failure?.querySelector(".bt");
    if (title) title.textContent = text;
  }
  failure?.querySelector("button")?.addEventListener(
    "click",
    () => {
      failure.hidden = true;
      if (frame) frame.hidden = false;
      mount(section, visitId).catch(() => fail("Видео не загрузилось"));
    },
    { once: true },
  );
  try {
    const response = await fetch(
      "/api/v1" + location.pathname + "/playback/" + block,
    );
    if (!response.ok) {
      const failure: unknown = await response.json();
      if (
        failure &&
        typeof failure === "object" &&
        "error" in failure &&
        failure.error === "viewer_session_unverified"
      ) {
        fail(
          "Защищённый просмотр недоступен: сервис видео не подтвердил сеанс зрителя.",
        );
        return;
      }
      throw new Error("playback_unavailable");
    }
    const session = playbackReply.parse(await response.json());
    const factory = await sdk();
    const chapters = session.annotations?.chapters ?? [];
    const tracks = session.annotations?.tracks ?? [];
    const item = {
      ...(session.drm ? { drm: session.drm } : {}),
      ...(chapters.length ? { chapters } : {}),
      ...(tracks.length
        ? {
            vtt: tracks.map((t) => ({
              label: t.language,
              srcLang: t.language,
              src: "data:text/vtt;charset=utf-8," + encodeURIComponent(t.vtt),
            })),
          }
        : {}),
    };
    const player = await factory.create(target, {
      url: session.embed,
      size: { height: "100%", width: "100%" },
      behavior: {
        autoPlay: false,
        localStorage: false,
        preload: "metadata",
        playsInline: true,
      },
      ui: { language: "ru" },
      ...(Object.keys(item).length ? { playlist: [item] } : {}),
    });
    if (session.seconds > 0) await player.seekTo(session.seconds);
    facade?.querySelector("button")?.addEventListener("click", () => {
      facade.hidden = true;
      player.play().catch(() => {
        facade.hidden = false;
      });
    });
    player.on(player.Events.Play, () => {
      if (facade) facade.hidden = true;
    });
    if (chapters.length) {
      const nav = document.createElement("nav");
      nav.className = "chips";
      nav.setAttribute("aria-label", "Главы видео");
      for (const chapter of chapters) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn sm sec";
        button.textContent =
          Math.floor(chapter.position / 60) +
          ":" +
          String(chapter.position % 60).padStart(2, "0") +
          " · " +
          chapter.title;
        button.onclick = async () => {
          try {
            await player.seekTo(chapter.position);
            if (facade) facade.hidden = true;
          } catch {
            notify("Не удалось перейти к главе.");
          }
        };
        nav.append(button);
      }
      section.append(nav);
    }
    if (tracks.length) {
      const label = document.createElement("label"),
        select = document.createElement("select");
      label.textContent = "Субтитры ";
      select.className = "inp";
      select.add(new Option("Выключены", ""));
      for (const track of tracks)
        select.add(new Option(track.language, track.language));
      select.onchange = async () => {
        try {
          if (select.value) await player.enableTextTrack(select.value);
          else await player.disableTextTrack();
        } catch {
          notify("Не удалось переключить субтитры.");
        }
      };
      player.on(player.Events.CurrentTrackChanged, ({ data }) => {
        select.value = data.item?.id ?? "";
      });
      label.append(select);
      section.append(label);
    }
    if (!visitId) return;
    let latest = session.seconds;
    let sent = session.seconds;
    let playing = false;
    let pending = false;
    let saving = false;
    const status = message;
    async function flush() {
      if (!pending || saving || latest === sent) return;
      saving = true;
      const seconds = latest;
      pending = false;
      try {
        await save({ block, recording: session.recording, seconds, visitId });
        sent = seconds;
        section.dataset.saved = seconds.toFixed(1);
        status.textContent = "";
      } catch (error) {
        status.textContent =
          error instanceof Error && error.message === "visit_changed"
            ? "Урок открыт заново. Обнови страницу, чтобы сохранять позицию здесь."
            : "Не удалось сохранить позицию.";
      } finally {
        saving = false;
        if (pending) await flush();
      }
    }
    function checkpoint() {
      pending = true;
      flush().catch(() => {
        status.textContent = "Не удалось сохранить позицию.";
      });
    }
    player.on(player.Events.Play, () => {
      playing = true;
    });
    player.on(player.Events.TimeUpdate, ({ data: { currentTime } }) => {
      if (!playing || !Number.isFinite(currentTime) || currentTime < 0) return;
      latest = currentTime;
      if (Math.abs(latest - sent) >= 4) checkpoint();
    });
    let sample = 0;
    function readPosition(ended = false) {
      const order = ++sample;
      (ended ? player.getDuration() : player.getCurrentTime())
        .then((seconds) => {
          if (order !== sample || !Number.isFinite(seconds) || seconds < 0)
            return;
          latest = seconds;
          checkpoint();
        })
        .catch(checkpoint);
    }
    player.on(player.Events.Seeked, () => readPosition());
    player.on(player.Events.Pause, () => {
      playing = false;
      readPosition();
    });
    player.on(player.Events.Ended, () => {
      playing = false;
      readPosition(true);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && playing) checkpoint();
    });
    window.addEventListener("pagehide", () => {
      if (playing) checkpoint();
    });
  } catch {
    fail("Видео не загрузилось");
  }
}
async function startLesson() {
  let visitId: string | null = null;
  if (document.querySelector("[data-visit]")) {
    try {
      const response = await save({ visit: true });
      visitId = visitReply.parse(await response.json()).visitId;
    } catch {
      notify("Не удалось начать сохранение прогресса. Обнови страницу.");
    }
  }
  await Promise.all(
    Array.from(
      document.querySelectorAll<HTMLElement>("[data-recording-player]"),
      (section) => mount(section, visitId),
    ),
  );
}
startLesson().catch(() => {
  notify("Не удалось загрузить урок.");
});

const share = document.querySelector<HTMLButtonElement>("[data-share]");
share?.addEventListener("click", () => {
  if (share)
    shareLesson(share).catch(() => {
      notify("Не удалось подготовить ссылку.");
    });
});
async function shareLesson(share: HTMLButtonElement) {
  const url = new URL(share.dataset.share ?? location.pathname, location.origin)
    .href;
  try {
    if (navigator.share) await navigator.share({ title: document.title, url });
    else {
      await navigator.clipboard.writeText(url);
      notify("Ссылка скопирована");
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    notify("Скопируй ссылку: " + url);
  }
}
