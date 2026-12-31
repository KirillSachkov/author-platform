import { catalogueQuery } from "./resource-links.js";
import {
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
  const controls = card.querySelectorAll<HTMLButtonElement>('[data-rs="save"]');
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
    if (status) status.textContent = s;
    else toast(s);
  };
  try {
    if (kind === "archive" && card) {
      const target = libraryTarget.parse(JSON.parse(card.dataset.target!));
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
      const filename =
        target.id +
        ("componentId" in target
          ? "-" + target.componentId
          : "collectionId" in target
            ? "-collection-" + target.collectionId
            : "") +
        "-" +
        target.version +
        ".zip";
      const blob = await response.blob();
      if (button.isConnected) download(blob, filename);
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
    const details = field.closest("details");
    if (details) details.open = true;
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
const included = document.querySelector<HTMLDetailsElement>("[data-included]");
document
  .querySelector('a[href="#composition"]')
  ?.addEventListener("click", (event) => {
    if (!included) return;
    event.preventDefault();
    included.open = true;
    included.querySelector("summary")?.focus({ preventScroll: true });
    included.scrollIntoView({ block: "start" });
  });

let shelfSize: ResizeObserver | undefined;
function syncLinks() {
  const query = catalogueQuery(new URL(location.href).searchParams);
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    ".rs-collections a, .rs-page #materials .rs-card a",
  )) {
    link.setAttribute("href", link.pathname + query);
  }
}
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
    syncLinks();
  };
  layout();
  shelfSize = new ResizeObserver(layout);
  shelfSize.observe(cards);
}
mountCollections();
document.addEventListener("cabinet:visit", mountCollections);
document.addEventListener("cabinet:filter", syncLinks);
