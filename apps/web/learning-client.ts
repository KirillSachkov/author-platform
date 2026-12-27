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
// Recreated players share the visit. Finish the previous write before sending a newer position.
const writes = new WeakMap<HTMLElement, Promise<void>>();
// A time chosen before the player is there waits for it.
const wanted = new WeakMap<HTMLElement, number>();
function mountChapters(
  section: HTMLElement,
  chapters: { title: string; position: number }[],
  listeners: AbortController,
  seek: (seconds: number) => Promise<void>,
) {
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
          await seek(chapter.position);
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
  return follow;
}
async function mount(
  section: HTMLElement,
  visitId: string | null,
  play = false,
  mode: "normal" | "direct" | "recover" | "paused" = "normal",
) {
  const direct = mode === "direct";
  const listeners = new AbortController();
  const path = location.pathname;
  const target = section.querySelector<HTMLElement>("[data-player]");
  const message = section.querySelector<HTMLElement>("[data-player-status]");
  const block = section.dataset.block;
  if (!target || !message || !block) return;
  const facade = section.querySelector<HTMLElement>("[data-video-cover]");
  const failure = section.querySelector<HTMLElement>("[data-video-error]");
  const frame = section.querySelector<HTMLElement>(".video");
  const retry = failure?.querySelector("button");
  const alternate = document.createElement("button");
  alternate.type = "button";
  alternate.className = "btn sec sm";
  let permitted = false;
  function restart(next: typeof mode) {
    listeners.abort();
    players.delete(section);
    alternate.remove();
    if (failure) failure.hidden = true;
    if (frame) frame.hidden = false;
    if (facade) facade.hidden = false;
    target?.replaceChildren();
    mount(section, visitId, play, next).catch(() =>
      fail("Видео не загрузилось"),
    );
  }
  function fail(text: string) {
    if (frame) frame.hidden = true;
    if (failure) failure.hidden = false;
    const title = failure?.querySelector(".bt");
    if (title) title.textContent = text;
    if (permitted && !direct) {
      alternate.textContent = "Открыть плеер Kinescope";
      alternate.onclick = () => restart("direct");
      failure?.append(alternate);
    }
  }
  if (retry) retry.onclick = () => restart("normal");
  try {
    const [response, factory] = await Promise.all([
      fetch("/api/v1" + path + "/playback/" + block),
      direct ? null : sdk().catch(() => null),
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
    permitted = true;
    const chapters = session.annotations?.chapters ?? [];
    const positions = chapters.map((c) => c.position);
    let start = wanted.get(section) ?? session.seconds;
    if (direct) {
      // The provider can play without its parent-page SDK. Use only a newly
      // authorized embed, just as in the draft preview.
      const url = new URL(session.embed);
      if (session.drm)
        url.searchParams.set("drmauthtoken", session.drm.auth.token);
      const player = document.createElement("iframe");
      player.title = "Видеоплеер Kinescope";
      player.allow =
        "autoplay; encrypted-media; fullscreen; picture-in-picture";
      if (start > 0) url.searchParams.set("t", String(Math.floor(start)));
      player.referrerPolicy = "strict-origin";
      player.src = url.href;
      target.replaceChildren(player);
      if (facade) facade.hidden = true;
      alternate.textContent = "Перезапустить плеер";
      alternate.onclick = () => restart("direct");
      section.append(alternate);
      const jump = async (seconds: number) => {
        wanted.set(section, seconds);
        restart("direct");
      };
      players.set(section, { positions, jump });
      mountChapters(section, chapters, listeners, jump)?.(start);
      notify("В этом плеере позиция просмотра не сохраняется.");
      return;
    }
    if (!factory) return fail("Видео не загрузилось");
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
      ui: { language: "ru" },
      // The SDK encodes create options into the iframe URL.
      ...(session.drm ? { playlist: [{ drm: session.drm }] } : {}),
    });
    let playing = false;
    let started = false;
    let interruptedAt = start;
    let recovering = mode === "recover" || mode === "paused";
    function dispose() {
      listeners.abort();
      players.delete(section);
      void player.destroy().catch(() => undefined);
    }
    // The iframe can show its own error without notifying the page.
    if (session.drm) {
      alternate.textContent = "Перезапустить плеер";
      alternate.onclick = () => {
        if (started) wanted.set(section, interruptedAt);
        dispose();
        restart("normal");
      };
      frame?.after(alternate);
    }
    // Refresh a failed licence once. The provider's own reload reuses the old ticket.
    player.on(player.Events.Error, () => {
      if (listeners.signal.aborted || !section.isConnected) return;
      if (started) wanted.set(section, interruptedAt);
      dispose();
      if (recovering) fail("Видео не загрузилось");
      else restart(started && !playing ? "paused" : "recover");
    });
    if (chapters.length || tracks.length) {
      try {
        await player.setPlaylistItemOptions(item);
      } catch {
        notify("Не удалось загрузить главы или субтитры плеера.");
      }
    }
    if (listeners.signal.aborted) return;
    // A link may be pressed while the iframe, chapters or an earlier seek are loading.
    start = wanted.get(section) ?? session.seconds;
    if (start > 0 || wanted.has(section)) {
      do {
        interruptedAt = start = wanted.get(section) ?? start;
        try {
          await player.seekTo(start);
        } catch {
          if (!listeners.signal.aborted)
            notify("Не удалось перейти к этому месту записи.");
          break;
        }
      } while (
        !listeners.signal.aborted &&
        wanted.has(section) &&
        wanted.get(section) !== start
      );
    }
    if (listeners.signal.aborted) return;
    async function startPlayback() {
      if (!facade) return;
      try {
        await player.play();
        if (!listeners.signal.aborted) facade.hidden = true;
      } catch {
        if (listeners.signal.aborted) return;
        facade.hidden = false;
        if (!play) return;
        dispose();
        fail("Видео не загрузилось");
      }
    }
    if (!play)
      facade?.querySelector("button")?.addEventListener(
        "click",
        () => {
          startPlayback().catch(() => fail("Видео не загрузилось"));
        },
        { signal: listeners.signal },
      );
    player.on(player.Events.Play, () => {
      if (listeners.signal.aborted) return;
      started = playing = true;
      // Until the recording plays, a repeated attempt starts from the same place.
      wanted.delete(section);
      if (facade) facade.hidden = true;
    });
    const follow = mountChapters(
      section,
      chapters,
      listeners,
      async (seconds) => {
        await player.seekTo(seconds);
        if (facade && !listeners.signal.aborted) facade.hidden = true;
      },
    );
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
      if (
        listeners.signal.aborted ||
        !Number.isFinite(currentTime) ||
        currentTime < 0
      )
        return;
      interruptedAt = currentTime;
      if (playing && currentTime >= start + 1) recovering = false;
      follow?.(currentTime);
    });
    const jump = async (seconds: number) => {
      await player.seekTo(seconds);
      await startPlayback();
    };
    players.set(section, { positions, jump });
    player.on(player.Events.Pause, () => {
      playing = false;
    });
    const begin = async () => {
      if (mode === "paused") {
        if (facade) facade.hidden = true;
      } else if (play || wanted.has(section)) await startPlayback();
    };
    if (!visitId) {
      await begin();
      return;
    }
    let latest = session.seconds;
    let sent = session.seconds;
    let pending = false;
    let saving = false;
    const status = message;
    async function flush() {
      if (listeners.signal.aborted || !pending || saving || latest === sent)
        return;
      saving = true;
      const previous = writes.get(section);
      const write = async () => {
        if (previous) await previous;
        if (listeners.signal.aborted) return;
        const seconds = latest;
        pending = false;
        await save(
          { block, recording: session.recording, seconds, visitId },
          path,
        );
        if (listeners.signal.aborted) return;
        sent = seconds;
        section.dataset.saved = seconds.toFixed(1);
        status.textContent = "";
      };
      const result = write().catch((error: unknown) => {
        if (listeners.signal.aborted) return;
        status.textContent =
          error instanceof Error && error.message === "visit_changed"
            ? "Урок открыт заново. Обнови страницу, чтобы сохранять позицию здесь."
            : "Не удалось сохранить позицию.";
      });
      writes.set(section, result);
      await result;
      if (writes.get(section) === result) writes.delete(section);
      saving = false;
      if (pending && !listeners.signal.aborted) await flush();
    }
    function checkpoint() {
      if (listeners.signal.aborted) return;
      pending = true;
      flush().catch(() => {
        status.textContent = "Не удалось сохранить позицию.";
      });
    }
    player.on(player.Events.TimeUpdate, ({ data: { currentTime } }) => {
      if (
        listeners.signal.aborted ||
        !playing ||
        !Number.isFinite(currentTime) ||
        currentTime < 0
      )
        return;
      latest = currentTime;
      if (Math.abs(latest - sent) >= 4) checkpoint();
    });
    let sample = 0;
    function readPosition(ended = false) {
      if (listeners.signal.aborted) return;
      const order = ++sample;
      (ended ? player.getDuration() : player.getCurrentTime())
        .then((seconds) => {
          if (
            listeners.signal.aborted ||
            order !== sample ||
            !Number.isFinite(seconds) ||
            seconds < 0
          )
            return;
          interruptedAt = latest = seconds;
          checkpoint();
        })
        .catch(checkpoint);
    }
    player.on(player.Events.Seeked, () => readPosition());
    player.on(player.Events.Pause, () => readPosition());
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
    if (listeners.signal.aborted) return;
    fail("Видео не загрузилось");
  }
}
async function startVisit(article: HTMLElement) {
  let visitId: string | null = null;
  if (article.hasAttribute("data-visit")) {
    try {
      const response = await save({ visit: true });
      visitId = visitReply.parse(await response.json()).visitId;
      article.dataset.visitReady = "";
    } catch {
      if (article.isConnected)
        notify("Не удалось начать сохранение прогресса. Обнови страницу.");
    }
  }
  return visitId;
}
async function startLesson(article: HTMLElement) {
  const visit = startVisit(article);
  async function load(section: HTMLElement, play = false) {
    const visitId = await visit;
    if (article.isConnected) await mount(section, visitId, play);
  }
  await Promise.all(
    Array.from(
      article.querySelectorAll<HTMLElement>("[data-recording-player]"),
      (section) => {
        const button = section.querySelector<HTMLButtonElement>(
          "[data-video-cover] button",
        );
        if (!article.hasAttribute("data-defer-playback") || !button)
          return load(section);
        button.addEventListener(
          "click",
          () => {
            button.disabled = true;
            load(section, true)
              .catch(() => notify("Не удалось загрузить видео."))
              .finally(() => {
                button.disabled = false;
              });
          },
          { once: true },
        );
        return Promise.resolve();
      },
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
      section
        .querySelector<HTMLButtonElement>("[data-video-cover] button")
        ?.click();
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
