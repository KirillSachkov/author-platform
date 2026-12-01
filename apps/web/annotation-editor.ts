import {
  annotationDraft,
  annotations,
} from "../../packages/contracts/video-annotations.js";
import { fingerprint } from "./video-transfer.js";

function timestamp(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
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
  let revision = 0,
    localUrl = "";
  function release() {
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
    time.value = timestamp(position);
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
        chapters.replaceChildren();
        for (const c of draft.chapters) addChapter(c.position, c.title);
        renderTracks();
        status.textContent = "";
        save.disabled = false;
        el("chapter-fields").hidden = button.dataset.annotation !== "chapters";
        el("track-fields").hidden = !el("chapter-fields").hidden;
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
  el("current-chapter").onclick = () =>
    addChapter(Math.floor(video.currentTime), "").focus();
  const source = el<HTMLInputElement>("local-source");
  source.onchange = async () => {
    const file = source.files?.[0],
      token = ++revision;
    if (!file || !draft) return;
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
  save.onclick = async () => {
    if (!draft) return;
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
      return;
    }
    save.disabled = true;
    try {
      await command({
        action: "video_annotations_save",
        recordingId: draft.recordingId,
        version: draft.version,
        ...data.data,
      });
      location.reload();
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Не удалось сохранить черновик.";
      save.disabled = false;
    }
  };
}
