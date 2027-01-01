import { fresh } from "./resource-fresh.js";
import {
  libraryPath,
  intentReply,
  libraryFiles,
  libraryDownload,
  libraryTarget,
  type LibraryTarget,
} from "../../packages/contracts/club-library.js";
import { mountPreview } from "./resource-preview.js";
import { clubTask } from "./club-task.js";
import { libraryFailure } from "./club-library-view.js";
import { copyText } from "./copy-text.js";

const post = (path: string, data: unknown) =>
  fetch(libraryPath + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    redirect: "error",
    cache: "no-store",
  });
const when = (iso: string) => new Date(iso).toLocaleString("ru-RU");
function chooser(form: HTMLFormElement) {
  const article = form.closest<HTMLElement>("article")!;
  const { dataset } = article;
  const system = article.querySelector("[data-composition]");
  // On the page of the system a part can be switched off after the page is open.
  const chosen = () => {
    const wanted = libraryDownload.parse(
      JSON.parse(dataset.download ?? dataset.target!),
    );
    return "components" in wanted ? wanted.components : undefined;
  };
  const own = libraryTarget.parse(JSON.parse(dataset.target!));
  // The composition is a choice inside the whole edition.
  const target: LibraryTarget =
    system || chosen()
      ? { id: own.id, version: own.version, whole: true }
      : own;
  const { id, version } = target;
  const componentId = "componentId" in target ? target.componentId : undefined;
  const collectionId =
    "collectionId" in target ? target.collectionId : undefined;
  const intent = { id, version, componentId, collectionId };
  const context = async () =>
    document.querySelector("[data-context]")
      ? (await fresh("[data-context]")).textContent
      : "";
  let revision = 0;
  mountPreview(
    async () => {
      const note = await context();
      const response = await post("/files", target);
      if (!response.ok) throw new Error();
      const { bundle } = libraryFiles.parse(await response.json());
      return clubTask(
        intent,
        bundle,
        note,
        location.origin,
        undefined,
        chosen(),
      );
    },
    () => revision,
  );
  const button = form.querySelector("button")!;
  const note = form
    .closest("article")!
    .querySelector<HTMLElement>('[role="status"]')!;
  const fallback = form
    .closest("article")!
    .querySelector<HTMLTextAreaElement>("[data-copy]")!;
  function clearCommand() {
    fallback.value = "";
    fallback.hidden = true;
    note.textContent = "";
  }
  article.addEventListener("composition-change", () => {
    revision++;
    clearCommand();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const submitted = revision;
    const current = () => article.isConnected && revision === submitted;
    clearCommand();
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    note.textContent = "Проверяем доступ…";
    void context()
      .then(async (local) => {
        if (!current()) return;
        const response = await post("/select", intent);
        if (!current()) return;
        if (!response.ok) {
          note.textContent = libraryFailure(response.status);
          return;
        }
        const reply = intentReply.parse(await response.json());
        if (!current()) return;
        if (
          reply.componentId !== componentId ||
          reply.collectionId !== collectionId ||
          reply.bundle.id !== id ||
          reply.bundle.version !== version
        )
          throw new Error();
        const text = clubTask(
          intent,
          reply.bundle,
          local,
          location.origin,
          reply,
          chosen(),
        );
        const copied = await copyText(text, current);
        if (!current()) return;
        if (copied)
          note.textContent =
            "Скопировано. Запросить файлы можно до " +
            when(reply.expiresAt) +
            ".";
        else {
          fallback.value = text;
          fallback.hidden = false;
          fallback.focus();
          fallback.select();
          note.textContent = "Скопируй выделенный текст вручную.";
        }
      })
      .catch(() => {
        if (current()) note.textContent = libraryFailure(500);
      })
      .finally(() => {
        button.removeAttribute("aria-busy");
        button.disabled =
          !!system &&
          !system.querySelector('[data-switch][aria-checked="true"]');
      });
  });
}

function confirmation(form: HTMLFormElement) {
  const { request: id, hash: sha256, mode, expires } = form.dataset;
  const note =
    form.parentElement!.querySelector<HTMLElement>('[role="status"]')!;
  const code = form.querySelector("input")!;
  const pending = form.querySelector<HTMLElement>("[data-pending]")!;
  function approved() {
    pending.hidden = true;
    code.required = false;
    code.value = "";
    note.textContent = "Получение разрешено. Отменить можно до выдачи файлов.";
  }
  function finish(text: string) {
    form.hidden = true;
    note.textContent = text;
    clearTimeout(timer);
  }
  const timer = setTimeout(
    () => finish("Срок истёк. Начни заново."),
    Math.max(0, Date.parse(expires!) - Date.now()),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const action = (event.submitter as HTMLButtonElement | null)?.value;
    if (!action || form.hidden) return;
    const buttons = form.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    void post(
      "/request",
      action === "approve"
        ? { action, id, code: code.value, sha256, mode }
        : { action, id },
    )
      .then(async (res) => {
        const result = (await res.json()) as {
          status?: string;
          error?: string;
        };
        if (result.error === "invalid_code") {
          note.textContent = "Код не подошёл. Сверь шесть цифр с клиентом.";
          code.select();
        } else if (!res.ok) finish(libraryFailure(res.status));
        else if (result.status === "approved") approved();
        else if (result.status === "denied") finish("В выдаче отказано.");
        else if (result.status === "cancelled") finish("Запрос отменён.");
        else finish(libraryFailure(500));
      })
      .catch(() => {
        note.textContent = "Связь прервалась. Обнови страницу для проверки.";
      })
      .finally(() => buttons.forEach((b) => (b.disabled = false)));
  });
}
const choiceForm = document.querySelector<HTMLFormElement>("#cl-choice");
if (choiceForm) chooser(choiceForm);
const confirmationForm = document.querySelector<HTMLFormElement>("#cl-confirm");
if (confirmationForm) confirmation(confirmationForm);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

function manageConnections() {
  const origin = location.origin;
  const address = document.querySelector<HTMLElement>("[data-platform]");
  if (!address) return;
  if (
    !/^https:\/\/[a-z0-9.-]+(:\d+)?$|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(
      origin,
    )
  ) {
    address.textContent = "Проверь адрес платформы.";
    return;
  }
  address.textContent = origin;
  document.querySelector<HTMLElement>("[data-disconnect]")!.textContent =
    "node club-mcp.mjs revoke " + origin;
  for (const form of document.querySelectorAll<HTMLFormElement>(
    "form[data-mcp]",
  )) {
    const id = form.dataset.mcp;
    const command = form.querySelector<HTMLElement>("[data-connect]");
    if (command)
      command.textContent = "node club-mcp.mjs connect " + origin + " " + id;
    const note = form.querySelector<HTMLElement>('[role="status"]')!;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const action = (event.submitter as HTMLButtonElement | null)?.value;
      if (!action) return;
      const input = form.querySelector("input");
      const body =
        action === "create"
          ? { action: "create" }
          : action === "approve"
            ? { action: "approve", id, code: input!.value }
            : { action: "revoke", id };
      const buttons = form.querySelectorAll("button");
      buttons.forEach((b) => (b.disabled = true));
      note.textContent = "Проверяем…";
      void post("/mcp/manage", body)
        .then(async (response) => {
          if (response.ok) {
            location.reload();
            return;
          }
          const { error } = (await response.json()) as { error?: string };
          if (error === "invalid_code") {
            note.textContent = "Код не подошёл. Сверь шесть цифр с терминалом.";
            input?.select();
          } else if (response.status === 409)
            note.textContent = "Запусти клиент и проверь номер запроса.";
          else if (response.status === 429)
            note.textContent =
              "Лимит попыток или подключений исчерпан. Обнови страницу и отзови лишние подключения.";
          else note.textContent = libraryFailure(response.status);
        })
        .catch(() => {
          note.textContent =
            "Не удалось проверить подключение. Обнови страницу.";
        })
        .finally(() => buttons.forEach((b) => (b.disabled = false)));
    });
  }
}
manageConnections();
