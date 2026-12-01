import { parseVideoResponse } from "../../packages/contracts/video-result.js";
import { annotationEditor } from "./annotation-editor.js";
import { fingerprint, transfer } from "./video-transfer.js";
import type { MaterialCommand } from "../../packages/contracts/materials.js";
const states: Record<string, string> = {
  unknown:
    "Результат начала загрузки неизвестен. Нажми «Сверить с Kinescope». Метка записи",
  processing: "Файл принят, идёт обработка. Проверь готовность позже.",
  ready: "Запись готова.",
  failed: "Kinescope сообщил об ошибке обработки. Проверь запись в проекте.",
  rejected:
    "Kinescope отклонил загрузку. Проверь права ключа и создай новый видеоблок.",
  uploading: "Загрузка начата. Выбери тот же файл для продолжения.",
};
type Result = Exclude<ReturnType<typeof parseVideoResponse>, { error: string }>;
async function call(command: MaterialCommand) {
  const reply = await fetch("/api/v1/materials", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const result = parseVideoResponse(
    reply.status,
    await reply.json(),
    command.action,
  );
  if ("error" in result)
    throw new Error(
      result.error === "viewer_session_unverified"
        ? "Предпросмотр недоступен. Kinescope не подтверждает сеанс зрителя при выдаче лицензии."
        : result.error === "protection_required"
          ? "Защищённый предпросмотр недоступен. Проверь DRM проекта."
          : result.error === "replacement_conflict" ||
              result.error === "video_block_missing"
            ? "Видеоблок изменился. Обнови страницу и проверь правки."
            : result.error === "different_file"
              ? "Для продолжения нужен исходный файл."
              : reply.status === 503
                ? "Проверь подключение Kinescope у автора."
                : "Доступ к записи закрыт.",
    );
  return result;
}

async function showPreview(
  section: HTMLElement,
  materialId: string,
  blockId: string,
) {
  const result = await call({ action: "video_preview", materialId, blockId });
  if (!result.embed) throw new Error("Запись пока недоступна.");
  const place = section.querySelector("[data-frame]") ?? section;
  place.querySelector("iframe")?.remove();
  const frame = document.createElement("iframe");
  frame.title = "Предпросмотр записи";
  frame.src = result.embed;
  frame.allow = "encrypted-media; fullscreen";
  frame.style.width = "100%";
  place.append(frame);
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-draft-player]",
)) {
  button.onclick = () => {
    const block = button.closest<HTMLElement>(".video-block");
    const cover = button.closest<HTMLElement>("[data-video-cover]");
    if (block)
      void showPreview(
        block,
        button.dataset.lesson ?? "",
        button.dataset.draftPlayer ?? "",
      )
        .then(() => {
          if (cover) cover.hidden = true;
        })
        .catch((error: unknown) => {
          document.dispatchEvent(
            new CustomEvent("cabinet-toast", {
              detail:
                error instanceof Error
                  ? error.message
                  : "Не удалось открыть запись",
            }),
          );
        });
  };
}
for (const section of document.querySelectorAll<HTMLElement>("[data-video]")) {
  const file = section.querySelector("input"),
    status = section.querySelector("p"),
    start = section.querySelector<HTMLButtonElement>("[data-start]"),
    pause = section.querySelector<HTMLButtonElement>("[data-pause]"),
    check = section.querySelector<HTMLButtonElement>("[data-check]");
  const preview = section.querySelector<HTMLButtonElement>("[data-preview]"),
    replace = section.querySelector<HTMLButtonElement>("[data-replace]"),
    detach = section.querySelector<HTMLButtonElement>("[data-detach]");
  let previous: string | undefined;
  if (!preview || !replace || !detach) continue;
  if (!start || !pause || !check || !status || !file) continue;
  const ids = {
    materialId: section.dataset.lesson ?? "",
    blockId: section.dataset.video ?? "",
  };
  annotationEditor(section, ids);
  let active: AbortController | undefined;
  function describe(result: Result) {
    const row = result.attempt;
    if (result.warning === "retry_start")
      return "Запрос загрузки ещё не отправлен. Выбери тот же файл и повтори начало загрузки.";
    if (result.warning === "recording_mismatch")
      return "Kinescope вернул другую запись или проект. Передача остановлена. Проверь настройки проекта и повтори сверку.";
    if (row?.state === "uploading" && row.transferIssue === "expired")
      return (
        "Срок адреса передачи истёк. Сверь запись " +
        row.label +
        " в Kinescope. Если передача не завершена и нужен новый адрес, добавь новый видеоблок и выбери исходный файл."
      );
    return (
      (row
        ? (states[row.state] ?? "Состояние неизвестно.") +
          (row.state === "unknown" ? " " + row.label + "." : "") +
          (row.state === "uploading" && !row.endpoint
            ? " Адрес передачи утрачен. Проверь найденную запись у провайдера."
            : "")
        : "Файл ещё не загружен.") +
      (result.warning ? " Сверка временно недоступна. Повтори позже." : "")
    );
  }
  const refresh = async () => {
    const result = await call({ action: "video_status", ...ids });
    previous = result.attempt?.id;
    replace.disabled = detach.disabled = !previous;
    preview.disabled = result.attempt?.state !== "ready";
    const ready = section.querySelector<HTMLElement>("[data-video-ready]");
    if (ready) ready.hidden = preview.disabled;
    const sourceLabel = file.closest("label");
    if (sourceLabel) sourceLabel.hidden = !preview.disabled;
    start.hidden = pause.hidden = !preview.disabled;
    // The badge already says that a recording is ready.
    status.textContent =
      result.attempt?.state === "ready" && !result.warning
        ? ""
        : describe(result);
  };
  const report = (e: unknown) => {
    status.textContent =
      e instanceof Error ? e.message : "Не удалось связаться с сервером.";
  };
  const upload = async (
    selected: File,
    signal: AbortSignal,
    prior?: string,
  ) => {
    status.textContent = "Проверяем исходный файл…";
    const hash = await fingerprint(selected, signal);
    signal.throwIfAborted();
    const result = await call({
      ...(prior
        ? { action: "video_replace" as const, previous: prior }
        : { action: "video_start" as const }),
      ...ids,
      bytes: selected.size,
      filename: selected.name,
      fingerprint: hash,
    });
    status.textContent = describe(result);
    if (!result.attempt?.endpoint) return;
    await transfer(selected, result.attempt.endpoint, signal, (bytes) => {
      status.textContent = `Передано ${bytes} из ${selected.size} байт.`;
    });
    await refresh();
    location.reload();
  };
  const begin = (prior?: string) => {
    const selected = file.files?.[0];
    if (!selected?.size) {
      status.textContent = "Выбери непустой видеофайл.";
      return;
    }
    active = new AbortController();
    start.disabled = check.disabled = replace.disabled = detach.disabled = true;
    pause.hidden = false;
    pause.disabled = false;
    void upload(selected, active.signal, prior)
      .catch((e: unknown) => {
        if (active?.signal.aborted)
          status.textContent =
            "Загрузка приостановлена. Продолжи с тем же файлом.";
        else report(e);
      })
      .finally(() => {
        active = undefined;
        start.disabled = check.disabled = false;
        pause.disabled = true;
        replace.disabled = detach.disabled = !previous;
      });
  };
  start.onclick = () => begin();
  // The replacement asks for its file first.
  let replacing = false;
  file.addEventListener("change", () => {
    if (replacing && previous && file.files?.length) begin(previous);
    else if (file.files?.[0])
      status.textContent = "Выбран файл «" + file.files[0].name + "».";
    replacing = false;
  });
  replace.onclick = () => {
    if (!previous) return;
    if (file.files?.length) begin(previous);
    else {
      replacing = true;
      file.click();
    }
  };
  detach.onclick = () => {
    if (previous)
      void call({
        action: "video_detach",
        ...ids,
        previous,
        version: Number(section.dataset.version),
      })
        .then(() => location.reload())
        .catch(report);
  };
  preview.onclick = () => {
    void showPreview(section, ids.materialId, ids.blockId).catch(report);
  };
  pause.onclick = () => active?.abort();
  check.onclick = () => {
    void refresh().catch(report);
  };
  void refresh().catch(report);
}

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-delete-video], [data-choice]",
)) {
  button.onclick = () => {
    void fetch("/api/v1/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(button.dataset.choice
          ? {
              action: "video_resolve",
              blockId: button.dataset.block,
              version: Number(button.dataset.version),
            }
          : { action: "video_delete" }),
        materialId: button.dataset.material,
        recordingId: button.dataset.choice ?? button.dataset.deleteVideo,
      }),
    })
      .then((r) => {
        if (r.ok) location.reload();
        else
          button.textContent = button.dataset.choice
            ? "Версия черновика изменилась. Обнови страницу."
            : r.status === 409
              ? "Запись используется в публикации"
              : "Удаление не подтверждено. Повторить";
      })
      .catch(() => {
        button.textContent = "Ошибка связи. Повторить удаление";
      });
  };
}
