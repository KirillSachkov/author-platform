import { annotationSaves } from "./lesson-draft.js";
import {
  annotationDraft,
  annotationSaved,
  annotations,
} from "../../packages/contracts/video-annotations.js";
import { fingerprint } from "./video-transfer.js";

import { sdk } from "./kinescope-player.js";
import { playbackReply } from "../../packages/contracts/learning.js";
import type { Kinescope } from "@kinescope/player-iframe-api-loader/types/index.js";
import { clock } from "./video-time.js";
function readTime(value: string) {
  const match = /^(?:(\d+):)?([0-5]?\d):(\d{2})$/.exec(value);
  if (match && Number(match[3]) < 60)
    return (
      Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3])
    );
  if (/^\d+:[0-5]\d$/.test(value)) {
    const [minutes, seconds] = value.split(":").map(Number);
    return minutes! * 60 + seconds!;
  }
  return /^\d+$/.test(value) ? Number(value) : NaN;
}
export function annotationEditor(
  section: HTMLElement,
  ids: { materialId: string; blockId: string },
) {
  const panel = section.querySelector<HTMLElement>("[data-annotations]")!;
  const el = <T extends HTMLElement>(name: string) =>
    panel.querySelector<T>("[data-" + name + "]")!;
  const status = el("annotation-status"),
    chapters = el("chapter-list"),
    tracks = el("track-list"),
    video = el<HTMLVideoElement>("local-video");
  const save = el<HTMLButtonElement>("save-annotations");
  let draft: ReturnType<typeof annotationDraft.parse> | undefined;
  let original = "";
  let revision = 0,
    localUrl = "";
  let player: Kinescope.IframePlayer.Player | undefined;
  function clearPublished() {
    if (player) void player.destroy().catch(() => {});
    player = undefined;
    el("published-frame").replaceChildren();
  }
  function release() {
    clearPublished();
    revision++;
    video.pause();
    video.removeAttribute("src");
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = "";
    video.hidden = el("current-chapter").hidden = true;
    for (const input of panel.querySelectorAll<HTMLInputElement>(
      "input[type=file]",
    ))
      input.value = "";
  }
  function close() {
    release();
    panel.hidden = true;
    annotationSaves.delete(persist);
    draft = undefined;
  }
  async function command(body: object) {
    const reply = await fetch("/api/v1/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...ids, ...body }),
    });
    if (!reply.ok)
      throw new Error(
        reply.status === 409
          ? "Запись изменилась или ещё не готова. Открой редактор заново."
          : "Проверь время глав, названия и формат дорожек.",
      );
    return reply.json() as Promise<unknown>;
  }
  function removeButton(label: string, onClick: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn sm sec";
    button.textContent = label;
    button.onclick = onClick;
    return button;
  }
  function addChapter(position: number, title: string) {
    const row = document.createElement("div"),
      time = document.createElement("input"),
      name = document.createElement("input");
    row.className = "edlgb";
    time.className = name.className = "inp";
    time.value = clock(position);
    time.setAttribute("aria-label", "Начало главы");
    time.placeholder = "мм:сс";
    name.value = title;
    name.setAttribute("aria-label", "Название главы");
    name.placeholder = "Название главы";
    name.maxLength = 200;
    row.append(
      time,
      name,
      removeButton("Удалить главу", () => row.remove()),
    );
    chapters.append(row);
    return name;
  }
  function renderTracks() {
    tracks.replaceChildren();
    for (const track of draft?.tracks ?? []) {
      const row = document.createElement("div");
      row.className = "edlgb";
      row.append(
        track.language,
        removeButton("Снять дорожку", () => {
          if (draft) draft.tracks = draft.tracks.filter((t) => t !== track);
          renderTracks();
        }),
      );
      tracks.append(row);
    }
  }
  for (const button of section.querySelectorAll<HTMLButtonElement>(
    "[data-annotation]",
  )) {
    button.onclick = async () => {
      const showFields = () => {
        el("annotation-title").textContent = button.textContent;
        el("chapter-fields").hidden = button.dataset.annotation !== "chapters";
        el("track-fields").hidden = !el("chapter-fields").hidden;
      };
      if (draft) {
        showFields();
        return;
      }
      close();
      const token = revision;
      panel.hidden = false;
      status.textContent = "Открываем черновик…";
      save.disabled = true;
      el("annotation-title").textContent = button.textContent;
      el("chapter-fields").hidden = el("track-fields").hidden = true;
      try {
        const result = annotationDraft.parse(
          await command({ action: "video_annotations" }),
        );
        if (token !== revision) return;
        draft = result;
        original = JSON.stringify({
          chapters: result.chapters,
          tracks: result.tracks,
        });
        annotationSaves.add(persist);
        chapters.replaceChildren();
        for (const c of draft.chapters) addChapter(c.position, c.title);
        renderTracks();
        status.textContent = "";
        save.disabled = false;
        showFields();
      } catch (error) {
        if (token === revision)
          status.textContent =
            error instanceof Error
              ? error.message
              : "Не удалось открыть черновик.";
      }
    };
  }
  el("cancel-annotations").onclick = close;
  el("add-chapter").onclick = () => addChapter(0, "").focus();
  el("current-chapter").onclick = async () => {
    const active = revision;
    try {
      const seconds = player
        ? await player.getCurrentTime()
        : video.currentTime;
      if (active === revision && Number.isFinite(seconds))
        addChapter(Math.floor(seconds), "").focus();
    } catch {
      status.textContent = "Не удалось прочитать позицию видео.";
    }
  };
  el("published-source").onclick = async () => {
    if (!draft) return;
    release();
    const token = revision;
    try {
      const response = await fetch(
        "/api/v1/lessons/" + ids.materialId + "/playback/" + ids.blockId,
      );
      if (!response.ok) throw new Error();
      const session = playbackReply.parse(await response.json());
      if (session.recording !== draft?.recordingId) throw new Error();
      const factory = await sdk();
      if (token !== revision) return;
      const frame = document.createElement("div");
      el("published-frame").append(frame);
      const opened = await factory.create(frame, {
        url: session.embed,
        size: { width: "100%", height: 240 },
        behavior: { autoPlay: false, playsInline: true, localStorage: false },
        ...(session.drm ? { playlist: [{ drm: session.drm }] } : {}),
      });
      if (token !== revision) {
        await opened.destroy();
        return;
      }
      player = opened;
      el("current-chapter").hidden = false;
      status.textContent = "";
    } catch {
      if (token === revision)
        status.textContent =
          "У этой записи нет доступного опубликованного плеера. Выбери исходник или введи время вручную.";
    }
  };
  const source = el<HTMLInputElement>("local-source");
  source.onchange = async () => {
    const file = source.files?.[0],
      token = ++revision;
    if (!file || !draft) return;
    clearPublished();
    video.hidden = el("current-chapter").hidden = true;
    try {
      if (
        (await fingerprint(file, new AbortController().signal)) !==
        draft.fingerprint
      )
        throw new Error("Выбери исходный файл этой записи.");
      if (token !== revision) return;
      if (localUrl) URL.revokeObjectURL(localUrl);
      localUrl = URL.createObjectURL(file);
      video.src = localUrl;
      video.hidden = false;
      status.textContent = "";
      video.onloadedmetadata = () => {
        el("current-chapter").hidden = false;
      };
    } catch (error) {
      if (token === revision)
        status.textContent =
          error instanceof Error
            ? error.message
            : "Не удалось прочитать видео.";
    }
  };
  const upload = el<HTMLInputElement>("track-file");
  upload.onchange = async () => {
    const file = upload.files?.[0],
      session = draft,
      language = el<HTMLInputElement>("language").value.trim();
    if (!file || !session) return;
    upload.disabled = save.disabled = true;
    try {
      if (file.size > 480000) throw new Error();
      const track = { language, vtt: await file.text() };
      const next = [
        ...session.tracks.filter(
          (t) => t.language.toLowerCase() !== language.toLowerCase(),
        ),
        track,
      ];
      if (!annotations.shape.tracks.safeParse(next).success) throw new Error();
      if (draft === session) {
        session.tracks = next;
        renderTracks();
        status.textContent = "Дорожка готова к сохранению.";
      }
    } catch {
      if (draft === session)
        status.textContent =
          "Проверь язык и файл WebVTT (до 120 000 символов, до четырёх языков).";
    } finally {
      upload.disabled = false;
      if (draft === session) save.disabled = false;
      upload.value = "";
    }
  };
  async function persist() {
    if (!draft) return;
    if (save.disabled)
      throw new Error("Дождись завершения операции с записью.");
    const rows = Array.from(chapters.children, (row) => {
      const [time, name] = row.querySelectorAll("input");
      return {
        position: readTime(time!.value.trim()),
        title: name!.value.trim(),
      };
    }).sort((a, b) => a.position - b.position);
    const data = annotations.safeParse({
      chapters: rows,
      tracks: draft.tracks,
    });
    if (!data.success) {
      status.textContent =
        "Укажи название и разное время начала для каждой главы в формате мм:сс.";
      throw new Error(status.textContent);
    }
    if (JSON.stringify(data.data) === original) {
      close();
      return;
    }
    save.disabled = true;
    panel.inert = true;
    try {
      const { materialVersion } = annotationSaved.parse(
        await command({
          action: "video_annotations_save",
          recordingId: draft.recordingId,
          version: draft.version,
          ...data.data,
        }),
      );
      // Advance the publication form only if this edit follows the version on screen.
      for (const field of document.querySelectorAll<HTMLElement>(
        "#release-lesson,#rename-material,[data-choice]",
      )) {
        if (Number(field.dataset.version) === materialVersion - 1)
          field.dataset.version = String(materialVersion);
      }
      const version = document.querySelector("[data-draft-version]");
      if (version) version.textContent = String(materialVersion);
      const state = document.querySelector("[data-draft-state]");
      if (state) state.textContent = "сохранено · черновик";
      close();
      document.dispatchEvent(
        new CustomEvent("cabinet-toast", {
          detail: "Разметка сохранена в черновике.",
        }),
      );
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Не удалось сохранить черновик.";
      save.disabled = false;
      throw error;
    } finally {
      panel.inert = false;
    }
  }
  save.onclick = () => {
    void persist().catch(() => {
      /* The editor shows the validation or save error. */
    });
  };
}
