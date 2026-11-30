import type { Kinescope } from "@kinescope/player-iframe-api-loader/types/index.js";
import {
  playbackReply,
  visitReply,
} from "../../packages/contracts/learning.js";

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
      completion.textContent = next
        ? "Урок выполнен · Снять отметку"
        : "Отметить урок выполненным";
      if (document.querySelector(".lp-sidebar")) location.reload();
    })
    .catch(() => {
      const status = document.querySelector("[data-completion-status]");
      if (status)
        status.textContent = "Не удалось сохранить отметку. Повтори попытку.";
    })
    .finally(() => {
      completion.disabled = false;
    });
});
async function mount(section: HTMLElement, visitId: string | null) {
  const target = section.querySelector<HTMLElement>("[data-player]");
  const message = section.querySelector<HTMLElement>("[data-player-status]");
  const block = section.dataset.block;
  if (!target || !message || !block) return;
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
        message.textContent =
          "Защищённый просмотр недоступен: сервис видео не подтвердил сеанс зрителя.";
        return;
      }
      throw new Error("playback_unavailable");
    }
    const session = playbackReply.parse(await response.json());
    const factory = await sdk();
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
      ...(session.drm?.auth.token
        ? { playlist: [{ drm: { auth: { token: session.drm?.auth.token } } }] }
        : {}),
    });
    if (session.seconds > 0) await player.seekTo(session.seconds);
    message.textContent =
      session.seconds > 0
        ? "Сохранённая позиция: " + session.seconds.toFixed(1) + " с"
        : "";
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
        status.textContent = "Позиция сохранена: " + seconds.toFixed(1) + " с";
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
    message.textContent =
      "Воспроизведение недоступно. Обнови страницу, чтобы повторить попытку.";
  }
}
async function startLesson() {
  let visitId: string | null = null;
  if (completion) {
    try {
      const response = await save({ visit: true });
      visitId = visitReply.parse(await response.json()).visitId;
    } catch {
      const message = document.querySelector("[data-completion-status]");
      if (message)
        message.textContent =
          "Не удалось начать сохранение прогресса. Обнови страницу.";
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
  const message = document.querySelector("[data-completion-status]");
  if (message) message.textContent = "Не удалось загрузить урок.";
});

const share = document.querySelector<HTMLButtonElement>("[data-share]");
share?.addEventListener("click", () => {
  if (share)
    shareLesson(share).catch(() => {
      const status = document.querySelector("[data-share-status]");
      if (status) status.textContent = "Не удалось подготовить ссылку.";
    });
});
async function shareLesson(share: HTMLButtonElement) {
  const message = document.querySelector<HTMLElement>("[data-share-status]");
  const url = new URL(share.dataset.share ?? location.pathname, location.origin)
    .href;
  try {
    if (navigator.share) await navigator.share({ title: document.title, url });
    else {
      await navigator.clipboard.writeText(url);
      if (message) message.textContent = "Ссылка скопирована";
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (message) {
      const field = document.createElement("input");
      field.value = url;
      field.readOnly = true;
      field.setAttribute("aria-label", "Ссылка на материал");
      message.replaceChildren("Скопируй ссылку ", field);
      field.select();
    }
  }
}
