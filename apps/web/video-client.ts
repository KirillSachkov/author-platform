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
interface Result {
  attempt?: {
    id: string;
    label: string;
    transferIssue: string | null;
    state: string;
    endpoint: string | null;
  } | null;
  warning?: string;
  error?: string;
}
for (const section of document.querySelectorAll<HTMLElement>("[data-video]")) {
  const file = section.querySelector("input"),
    status = section.querySelector("p"),
    start = section.querySelector<HTMLButtonElement>("[data-start]"),
    pause = section.querySelector<HTMLButtonElement>("[data-pause]"),
    check = section.querySelector<HTMLButtonElement>("[data-check]");
  if (!start || !pause || !check || !status || !file) continue;
  const ids = {
    materialId: section.dataset.lesson ?? "",
    blockId: section.dataset.video ?? "",
  };
  let active: AbortController | undefined;
  async function call(command: MaterialCommand) {
    const reply = await fetch("/api/v1/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    const result = (await reply.json()) as Result;
    if (!reply.ok)
      throw new Error(
        result.error === "different_file"
          ? "Для продолжения нужен исходный файл."
          : reply.status === 503
            ? "Проверь подключение Kinescope у автора."
            : "Доступ к записи закрыт.",
      );
    return result;
  }
  function describe(result: Result) {
    const row = result.attempt;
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
    status.textContent = describe(
      await call({ action: "video_status", ...ids }),
    );
  };
  const report = (e: unknown) => {
    status.textContent =
      e instanceof Error ? e.message : "Не удалось связаться с сервером.";
  };
  const upload = async (selected: File, signal: AbortSignal) => {
    status.textContent = "Проверяем исходный файл…";
    const hash = await fingerprint(selected, signal);
    signal.throwIfAborted();
    const result = await call({
      action: "video_start",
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
  };
  start.onclick = () => {
    const selected = file.files?.[0];
    if (!selected?.size) {
      status.textContent = "Выбери непустой видеофайл.";
      return;
    }
    active = new AbortController();
    start.disabled = check.disabled = true;
    pause.disabled = false;
    void upload(selected, active.signal)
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
      });
  };
  pause.onclick = () => active?.abort();
  check.onclick = () => {
    void refresh().catch(report);
  };
  void refresh().catch(report);
}
