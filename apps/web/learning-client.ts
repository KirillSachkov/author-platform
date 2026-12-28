import { followCodes, moment } from "./video-time.js";
import { sdk } from "./kinescope-player.js";
import {
  playbackReply,
  visitReply,
} from "../../packages/contracts/learning.js";

function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
async function save(body: object, path = location.pathname) {
  const result = await fetch("/api/v1" + path + "/progress", {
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
// A lesson has the same action above and below the text.
function mountCompletions(article: HTMLElement) {
  const completions =
    article.querySelectorAll<HTMLButtonElement>("[data-completed]");
  const failed = "Не удалось сохранить отметку. Повтори попытку.";
  const stale =
    "Отметка сохранена. Обнови страницу, чтобы увидеть прогресс в программе.";
  function mark(done: boolean) {
    for (const button of completions) {
      button.dataset.completed = String(done);
      button.setAttribute("aria-pressed", String(done));
      button.classList.toggle("on", done);
    }
  }
  for (const completion of completions)
    completion.addEventListener("click", () => {
      const next = completion.dataset.completed !== "true";
      for (const button of completions) button.disabled = true;
      for (const detail of [failed, stale])
        document.dispatchEvent(
          new CustomEvent("cabinet-toast-dismiss", { detail }),
        );
      save({ completed: next })
        .then(
          () => {
            if (!completion.isConnected) return;
            mark(next);
            return refreshProgramme(article).catch(() => {
              if (completion.isConnected) notify(stale);
            });
          },
          () => {
            if (completion.isConnected) notify(failed);
          },
        )
        .finally(() => {
          for (const button of completions) button.disabled = false;
          if (completion.isConnected) completion.focus({ preventScroll: true });
        });
    });
}
// The server recounts the programme; its live parts are taken from a fresh page.
async function refreshProgramme(article: HTMLElement) {
  if (!document.querySelector("[data-live]")) return;
  const reply = await fetch(location.href);
  if (!reply.ok) throw new Error("programme_unavailable");
  const fresh = new DOMParser().parseFromString(
    await reply.text(),
    "text/html",
  );
  if (!article.isConnected) return;
  for (const part of document.querySelectorAll<HTMLElement>("[data-live]")) {
    const from = fresh.querySelector(
      `[data-live="${CSS.escape(part.dataset.live ?? "")}"]`,
    );
    if (!from) throw new Error("programme_unavailable");
    const bar = part.querySelector<HTMLElement>(".bar > span");
    const updatedBar = from.querySelector<HTMLElement>(".bar > span");
    if (bar && updatedBar) {
      bar.style.width = updatedBar.style.width;
      const count = part.querySelector(".mono");
      if (count)
        count.textContent = from.querySelector(".mono")?.textContent ?? "";
    } else {
      part.replaceChildren(...from.childNodes);
    }
  }
}
interface Mounted {
  positions: number[];
  jump: (seconds: number) => Promise<void>;
}
const players = new WeakMap<HTMLElement, Mounted>();
// A time chosen before the player is there waits for it.
const wanted = new WeakMap<HTMLElement, number>();
async function mount(
  section: HTMLElement,
  visit: Promise<string | null> | null,
  playRequested = false,
) {
  const path = location.pathname;
  const target = section.querySelector<HTMLElement>("[data-player]");
  const message = section.querySelector<HTMLElement>("[data-player-status]");
  const block = section.dataset.block;
  if (!target || !message || !block) return;
  const facade = section.querySelector<HTMLElement>("[data-video-cover]");
  const failure = section.querySelector<HTMLElement>("[data-video-error]");
  const frame = section.querySelector<HTMLElement>(".video");
  const button = facade?.querySelector("button");
  const listeners = new AbortController();
  // A press on the poster while the player loads belongs to this same attempt.
  let playWhenReady: (() => Promise<void>) | undefined;
  if (button) {
    button.disabled = playRequested;
    button.addEventListener(
      "click",
      () => {
        if (playWhenReady) {
          playWhenReady().catch(() => fail("Видео не загрузилось"));
        } else {
          playRequested = true;
          button.disabled = true;
        }
      },
      { signal: listeners.signal },
    );
  }
  function fail(text: string) {
    listeners.abort();
    players.delete(section);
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
      mount(section, visit, playRequested).catch(() =>
        fail("Видео не загрузилось"),
      );
    },
    { once: true },
  );
  try {
    const [response, factory] = await Promise.all([
      fetch("/api/v1" + path + "/playback/" + block),
      sdk(),
    ]);
    if (!response.ok) {
      const failure: unknown = await response.json();
      if (
        failure &&
        typeof failure === "object" &&
        "error" in failure &&
        failure.error === "viewer_session_unverified"
      ) {
        fail("Видео сейчас недоступно. Обнови страницу и попробуй снова.");
        return;
      }
      throw new Error("playback_unavailable");
    }
    const session = playbackReply.parse(await response.json());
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
    // Keep a stable host even when the SDK replaces the supplied node.
    const slot = document.createElement("div");
    target.replaceChildren(slot);
    const player = await factory.create(slot, {
      url: session.embed,
      size: { height: "100%", width: "100%" },
      behavior: {
        autoPlay: false,
        localStorage: false,
        preload: "metadata",
        playsInline: true,
      },
      ui: { language: "ru", controls: true, mainPlayButton: true },
      // The SDK encodes create options into the iframe URL.
      ...(session.drm ? { playlist: [{ drm: session.drm }] } : {}),
    });
    if (chapters.length || tracks.length) {
      try {
        await player.setPlaylistItemOptions(item);
      } catch {
        notify("Не удалось загрузить главы или субтитры плеера.");
      }
    }
    if (session.seconds > 0)
      await player
        .seekTo(session.seconds)
        .catch(() => notify("Не удалось продолжить с места остановки."));
    let starts = 0;
    function playbackFailed(error: unknown) {
      // The SDK forwards errors from another window via postMessage.
      if (
        listeners.signal.aborted ||
        (typeof error === "object" &&
          error !== null &&
          "name" in error &&
          error.name === "NotAllowedError")
      )
        return;
      if (facade) facade.hidden = false;
      fail("Видео не загрузилось");
      player.destroy().catch(() => undefined);
    }
    // A chapter can expose the iframe before the first Play. Its own controls
    // report a failed load through an event, without a play() promise.
    player.on(player.Events.Error, ({ data }) => {
      if (!starts) playbackFailed(data.error);
    });
    async function startPlayback() {
      if (!facade || listeners.signal.aborted) return;
      playRequested = true;
      // The browser may require a gesture inside the iframe.
      facade.hidden = true;
      const before = starts;
      try {
        await player.play();
      } catch (error) {
        if (starts === before) playbackFailed(error);
      }
    }
    let playing = false;
    player.on(player.Events.Play, () => {
      starts++;
      playing = true;
      // Until the recording plays, a repeated attempt starts from the same place.
      wanted.delete(section);
      if (facade) facade.hidden = true;
    });
    let follow: ((seconds: number) => void) | undefined;
    if (chapters.length) {
      const nav = document.createElement("nav");
      nav.className = "timecodes";
      nav.setAttribute("aria-label", "Таймкоды");
      const codes: { at: number; row: HTMLElement }[] = [];
      for (const chapter of chapters) {
        const button = document.createElement("button");
        button.type = "button";
        const time = document.createElement("time");
        time.textContent = moment(chapter.position);
        const title = document.createElement("span");
        title.textContent = chapter.title;
        button.append(time, title);
        button.onclick = async () => {
          try {
            await player.seekTo(chapter.position);
            if (facade) facade.hidden = true;
            follow?.(chapter.position);
          } catch {
            notify("Не удалось перейти к главе.");
          }
        };
        nav.append(button);
        codes.push({ at: chapter.position, row: button });
      }
      follow = followCodes(nav, codes);
      section.append(nav);
      listeners.signal.addEventListener("abort", () => nav.remove(), {
        once: true,
      });
    }
    if (tracks.length) {
      const controls = document.createElement("div");
      controls.className = "chips";
      for (const language of [...tracks.map((t) => t.language), ""]) {
        const button = document.createElement("button");
        button.className = "btn sm sec";
        button.type = "button";
        button.textContent = language
          ? "Субтитры: " + language
          : "Выключить субтитры";
        button.onclick = async () => {
          try {
            if (language) await player.enableTextTrack(language);
            else await player.disableTextTrack();
          } catch {
            notify("Не удалось переключить субтитры.");
          }
        };
        controls.append(button);
      }
      section.append(controls);
      listeners.signal.addEventListener("abort", () => controls.remove(), {
        once: true,
      });
    }
    // The current part is marked for everyone, also when the position is not saved.
    player.on(player.Events.TimeUpdate, ({ data: { currentTime } }) => {
      if (Number.isFinite(currentTime)) follow?.(currentTime);
    });
    const jump = async (seconds: number) => {
      await player.seekTo(seconds);
      wanted.set(section, seconds);
      await startPlayback();
    };
    playWhenReady = startPlayback;
    players.set(section, { positions: chapters.map((c) => c.position), jump });
    const begin = async () => {
      const seconds = wanted.get(section);
      if (seconds !== undefined)
        await player
          .seekTo(seconds)
          .catch(() => notify("Не удалось перейти к этому месту записи."));
      if (playRequested || seconds !== undefined) await startPlayback();
    };
    if (!visit) {
      await begin();
      return;
    }
    const ready = visit;
    let latest = session.seconds;
    let sent = session.seconds;
    let pending = false;
    let saving = false;
    const status = message;
    async function flush() {
      if (!pending || saving || latest === sent) return;
      saving = true;
      const seconds = latest;
      pending = false;
      try {
        const visitId = await ready;
        if (!visitId) return;
        await save(
          { block, recording: session.recording, seconds, visitId },
          path,
        );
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
    player.on(player.Events.TimeUpdate, ({ data: { currentTime } }) => {
      if (!playing || !Number.isFinite(currentTime) || currentTime < 0) return;
      latest = currentTime;
      if (Math.abs(latest - sent) >= 4) checkpoint();
    });
    let sample = 0;
    function readPosition(ended = false) {
      if (!starts) return;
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
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden && playing) checkpoint();
      },
      { signal: listeners.signal },
    );
    window.addEventListener(
      "pagehide",
      () => {
        if (playing) checkpoint();
      },
      { signal: listeners.signal },
    );
    await begin();
  } catch {
    fail("Видео не загрузилось");
  }
}
async function startVisit(article: HTMLElement) {
  try {
    const response = await save({ visit: true });
    const { visitId } = visitReply.parse(await response.json());
    article.dataset.visitReady = "";
    return visitId;
  } catch {
    if (article.isConnected)
      notify("Не удалось начать сохранение прогресса. Обнови страницу.");
    return null;
  }
}
async function startLesson(article: HTMLElement) {
  const visit = article.hasAttribute("data-visit") ? startVisit(article) : null;
  await Promise.all(
    Array.from(
      article.querySelectorAll<HTMLElement>("[data-recording-player]"),
      (section) => mount(section, visit),
    ),
  );
}
// A time in the text need not be the start of a part of the recording.
function followTimes(article: HTMLElement) {
  const sections = Array.from(
    article.querySelectorAll<HTMLElement>("[data-recording-player]"),
  );
  for (const link of article.querySelectorAll<HTMLAnchorElement>(
    '.prose a[href^="#t="]',
  )) {
    const time = /^#t=(\d{1,6})$/.exec(link.hash)?.[1];
    if (!time || !sections[0]) continue;
    const seconds = Number(time);
    link.addEventListener("click", (event) => {
      event.preventDefault();
      // With several recordings the one that lists this time takes the link.
      const section =
        sections.find((s) => players.get(s)?.positions.includes(seconds)) ??
        sections[0]!;
      const mounted = players.get(section);
      if (mounted) {
        mounted
          .jump(seconds)
          .catch(() => notify("Не удалось перейти к этому месту записи."));
        return;
      }
      wanted.set(section, seconds);
      const failure = section.querySelector<HTMLElement>("[data-video-error]");
      if (failure && !failure.hidden)
        failure.scrollIntoView({ block: "center" });
    });
  }
}
let currentArticle: HTMLElement | null = null;
function visit() {
  const article = document.querySelector<HTMLElement>(
    "article.lpad, article.cpage",
  );
  if (article === currentArticle) return;
  currentArticle = article;
  if (!article) return;
  mountCompletions(article);
  followTimes(article);
  startLesson(article).catch(() => {
    if (article.isConnected) notify("Не удалось загрузить урок.");
  });
}
visit();
document.addEventListener("cabinet:visit", visit);
document.addEventListener("click", (event) => {
  const share =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-share]")
      : null;
  if (share)
    shareLesson(share).catch(() => {
      if (share.isConnected) notify("Не удалось подготовить ссылку.");
    });
});
// Plain HTTP pages have no clipboard of their own; a selected text can still be copied.
function copySelected(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.fontSize = "16px";
  document.body.append(area);
  area.focus({ preventScroll: true });
  area.select();
  area.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
async function copy(text: string) {
  if (!window.isSecureContext) return copySelected(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copySelected(text);
  }
}
let copied = 0;
async function shareLesson(share: HTMLButtonElement) {
  const url = new URL(share.dataset.share ?? location.pathname, location.origin)
    .href;
  document.querySelector(".sharelink")?.remove();
  const done = await copy(url);
  if (!share.isConnected) return;
  share.focus({ preventScroll: true });
  if (done) {
    notify("Ссылка скопирована");
    window.clearTimeout(copied);
    document.querySelector(".ab.copied")?.classList.remove("copied");
    share.classList.add("copied");
    copied = window.setTimeout(() => {
      share.classList.remove("copied");
    }, 2500);
    return;
  }
  notify("Браузер не дал скопировать. Ссылка ниже.");
  const panel = share.closest(".acts");
  const field = document.createElement("label");
  field.className = "sharelink";
  field.textContent = "Скопируй ссылку";
  const input = document.createElement("input");
  input.readOnly = true;
  input.value = url;
  field.append(input);
  (panel ?? document.querySelector(".view > *"))?.after(field);
  input.focus();
  input.select();
}
