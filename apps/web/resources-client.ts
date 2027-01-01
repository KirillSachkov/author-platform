import { mountPreview } from "./resource-preview.js";
import {
  archiveName,
  libraryDownload,
  libraryPath,
  libraryTarget,
} from "../../packages/contracts/club-library.js";
import { libraryFailure } from "./club-library-view.js";
import { mountFiles } from "./resource-files-client.js";
import { fresh } from "./resource-fresh.js";
import { copyText } from "./copy-text.js";

const toast = (text: string) =>
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
async function toggleSaved(card: HTMLElement, button: HTMLButtonElement) {
  const controls = [
    ...card.querySelectorAll<HTMLButtonElement>('[data-rs="save"]'),
  ].filter((control) => control.closest("[data-resource]") === card);
  if (button.disabled) return;
  controls.forEach((b) => (b.disabled = true));
  const saved = button.getAttribute("aria-pressed") !== "true";
  try {
    const target = card.dataset.target
      ? libraryTarget.parse(JSON.parse(card.dataset.target))
      : null;
    const response = await fetch(
      target ? libraryPath + "/bookmark" : "/api/v1/courses/resources",
      {
        redirect: "error",
        cache: "no-store",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(target ?? { id: card.dataset.resource }),
          saved,
        }),
      },
    );
    const result: unknown = await response.json();
    if (
      !response.ok ||
      !result ||
      typeof result !== "object" ||
      !("saved" in result) ||
      result.saved !== saved
    )
      throw new Error();
    controls.forEach((b) => {
      b.setAttribute("aria-pressed", String(saved));
      b.setAttribute(
        "aria-label",
        (saved ? "Убрать из закладок" : "В закладки") +
          " · " +
          card.querySelector("h1,h3")!.textContent,
      );
    });
    button.dispatchEvent(new Event("bookmark-change", { bubbles: true }));
    if (!saved && button.hasAttribute("data-remove-only")) button.remove();
  } catch {
    toast("Не удалось изменить закладку. Попробуй ещё раз.");
  } finally {
    controls.forEach((b) => (b.disabled = false));
  }
}
function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

async function action(button: HTMLButtonElement, kind: string) {
  const card = button.closest<HTMLElement>("[data-resource]");
  if (kind === "save" && card) return toggleSaved(card, button);
  button.disabled = true;
  const status = card?.querySelector<HTMLElement>('[role="status"]');
  const message = (s: string) => {
    if (status && !card?.matches(".tl")) status.textContent = s;
    else toast(s);
  };
  try {
    if (kind === "archive" && card) {
      const target = libraryDownload.parse(
        JSON.parse(card.dataset.download ?? card.dataset.target!),
      );
      const response = await fetch(libraryPath + "/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(target),
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) {
        message(libraryFailure(response.status));
        return;
      }
      if (response.headers.get("Content-Type") !== "application/zip")
        throw new Error();
      const blob = await response.blob();
      if (button.isConnected) download(blob, archiveName(target));
      return;
    }
    const selector =
      kind === "all"
        ? "[data-resource-bundle]"
        : kind === "example"
          ? "[data-example]"
          : kind === "link"
            ? "[data-link]"
            : "[data-agent]";
    const field = await fresh(selector);
    if (!button.isConnected) return;
    if (kind === "export") {
      download(
        new Blob([field.textContent], { type: "text/plain;charset=utf-8" }),
        "resource.txt",
      );
      return;
    }
    if (await copyText(field.textContent)) {
      message(
        kind === "link"
          ? "Ссылка скопирована"
          : kind === "example"
            ? "Пример скопирован"
            : kind === "all"
              ? "Инструкции скопированы"
              : "Текст для агента скопирован",
      );
      return;
    }
    field.hidden = false;
    field.closest("dialog")?.showModal();
    if (field instanceof HTMLTextAreaElement) {
      field.focus();
      field.select();
    } else {
      const range = document.createRange();
      range.selectNodeContents(field);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      field.scrollIntoView({ block: "center" });
    }
    message("Скопируй выделенный текст вручную.");
  } catch {
    message("Не удалось подтвердить доступ и актуальность. Обнови страницу.");
  } finally {
    button.disabled = false;
  }
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>(
    "button[data-rs],button[data-copy-resources]",
  );
  if (button)
    action(button, button.dataset.rs ?? "all").catch(() =>
      toast("Не удалось выполнить действие."),
    );
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && document.querySelector("[data-resource]"))
    location.reload();
});

const browser = document.querySelector<HTMLElement>("[data-files]");
if (browser) mountFiles(browser);
else if (!document.querySelector("#cl-choice"))
  mountPreview(async () => (await fresh("[data-agent]")).textContent);
let shelfSize: ResizeObserver | undefined;
function mountCollections() {
  shelfSize?.disconnect();
  const shelf = document.querySelector<HTMLElement>(".rs-collections");
  if (!shelf) return;
  const cards = shelf.querySelector<HTMLElement>("#rs-sets")!;
  const button = shelf.querySelector("button")!;
  const items = [...cards.querySelectorAll<HTMLElement>(".kc-item")];
  let expanded = button.getAttribute("aria-expanded") === "true";
  function layout() {
    const columns =
      getComputedStyle(cards).gridTemplateColumns.split(" ").length;
    button.hidden = items.length <= columns;
    button.setAttribute("aria-expanded", String(expanded));
    button.querySelector("span")!.textContent = expanded
      ? "Свернуть"
      : `Все подборки (${items.length})`;
    items.forEach((card, i) => {
      card.hidden = !expanded && i >= columns;
    });
  }
  button.onclick = () => {
    expanded = !expanded;
    const url = new URL(location.href);
    if (expanded) url.searchParams.set("expanded", "1");
    else url.searchParams.delete("expanded");
    history.replaceState(history.state, "", url);
    layout();
  };
  layout();
  shelfSize = new ResizeObserver(layout);
  shelfSize.observe(cards);
}
mountCollections();

// The search of the section looks through every kind. It changes the list in
// place, and the address keeps it for a reload and for «Назад».
let asked: AbortController | undefined;
async function search(form: HTMLFormElement) {
  asked?.abort();
  const mine = (asked = new AbortController());
  const url = new URL(form.action);
  for (const [name, value] of new FormData(form))
    if (typeof value === "string" && value.trim())
      url.searchParams.set(name, value.trim());
  const list = document.querySelector<HTMLElement>("[data-tool-list]")!;
  const ask = new URL(url);
  ask.searchParams.set("fragment", "results");
  const reply = await fetch(ask, {
    signal: mine.signal,
    cache: "no-store",
    redirect: "error",
  });
  if (!reply.ok) throw new Error();
  const next = new DOMParser()
    .parseFromString(await reply.text(), "text/html")
    .querySelector("[data-tool-list]");
  if (!next) throw new Error();
  if (mine.signal.aborted || !list.isConnected) return;
  list.replaceChildren(...next.childNodes);
  history.replaceState(history.state, "", url);
  document.dispatchEvent(new Event("cabinet:filter"));
  mountCollections();
}
function mountSearch() {
  const form = document.querySelector<HTMLFormElement>("[data-tool-search]");
  if (!form) return;
  let timer = 0;
  const run = (delay: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      search(form).catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError"))
          toast("Не удалось выполнить поиск. Попробуй ещё раз.");
      });
    }, delay);
  };
  form.oninput = () => run(180);
  form.onsubmit = (event) => {
    event.preventDefault();
    run(0);
  };
}
mountSearch();
document.addEventListener("cabinet:visit", () => {
  asked?.abort();
  mountCollections();
  mountSearch();
});
// The menu counts bookmarks. The list keeps a card whose mark was just removed:
// it can be returned by the same press.
document.addEventListener("bookmark-change", ({ target }) => {
  const count = document.querySelector(
    'a[href="/courses/resources?filter=saved"] .fmc',
  );
  if (!count || !(target instanceof Element)) return;
  const step = target.getAttribute("aria-pressed") === "true" ? 1 : -1;
  count.textContent = String(Math.max(0, Number(count.textContent) + step));
});
