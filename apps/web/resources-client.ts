import { bindDialog } from "./dialog-client.js";
import { copyText } from "./copy-text.js";

const toast = (text: string) =>
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
function openTip(button: HTMLButtonElement, tip: HTMLElement) {
  if (tip.matches(":popover-open")) return;
  tip.showPopover();
  button.setAttribute("aria-expanded", "true");
  const rect = button.getBoundingClientRect();
  const scale =
    document.body.getBoundingClientRect().width / document.body.offsetWidth;
  const above = rect.top / scale - tip.offsetHeight - 6;
  tip.style.left =
    Math.max(
      8,
      Math.min(
        innerWidth / scale - tip.offsetWidth - 8,
        rect.right / scale - tip.offsetWidth + 6,
      ),
    ) + "px";
  tip.style.top =
    (above > 8
      ? above
      : Math.max(
          8,
          Math.min(
            innerHeight / scale - tip.offsetHeight - 8,
            rect.bottom / scale + 6,
          ),
        )) + "px";
}
function bindTip(button: HTMLButtonElement, tip: HTMLElement) {
  let timer = 0,
    pinned = false,
    dismiss = false;
  const cancel = () => window.clearTimeout(timer);
  const close = () => {
    if (!pinned)
      timer = window.setTimeout(() => {
        if (
          !pinned &&
          !button.matches(":hover,:focus-visible") &&
          !tip.matches(":hover,:focus-within")
        )
          tip.hidePopover();
      }, 150);
  };
  tip.onbeforetoggle = (event) => {
    if (event.newState === "closed") {
      pinned = false;
      button.setAttribute("aria-expanded", "false");
      cancel();
    }
  };
  tip.onpointerenter = cancel;
  tip.onpointerleave = close;
  button.onpointerenter = (e) => {
    if (e.pointerType === "mouse") {
      cancel();
      openTip(button, tip);
    }
  };
  button.onpointerleave = close;
  button.onfocus = () => {
    if (button.matches(":focus-visible")) openTip(button, tip);
  };
  button.onblur = close;
  button.onpointerdown = () => {
    dismiss = pinned;
  };
  button.onclick = (e) => {
    if (pinned || (dismiss && e.detail)) {
      dismiss = false;
      tip.hidePopover();
      return;
    }
    openTip(button, tip);
    pinned = true;
  };
}

async function toggleSaved(card: HTMLElement, button: HTMLButtonElement) {
  const controls = card.querySelectorAll<HTMLButtonElement>('[data-rs="save"]');
  if (button.disabled) return;
  controls.forEach((b) => (b.disabled = true));
  const saved = button.getAttribute("aria-pressed") !== "true";
  try {
    const response = await fetch("/api/v1/courses/resources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: card.dataset.resource, saved }),
    });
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
          card.querySelector("h3")!.textContent,
      );
    });
    button.dispatchEvent(new Event("bookmark-change", { bubbles: true }));
    if (
      !saved &&
      new URLSearchParams(location.search).get("filter") === "saved"
    )
      card.querySelector("dialog")?.close();
  } catch {
    toast("Не удалось изменить закладку. Попробуй ещё раз.");
  } finally {
    controls.forEach((b) => (b.disabled = false));
  }
}
async function copyResource(
  card: HTMLElement,
  dialog: HTMLDialogElement,
  action: "copy" | "link" | "example",
) {
  const link = action === "link";
  const text = card.querySelector<HTMLElement>(
    action === "example" ? ".rs-text" : "[data-agent]",
  )!;
  const url = card.dataset.url!;
  if (await copyText(link ? url : text.textContent)) {
    const preview = !dialog.open;
    dialog.close();
    toast(
      link
        ? "Ссылка скопирована"
        : action === "example"
          ? "Пример скопирован"
          : "Текст для агента скопирован",
    );
    if (preview && !link) {
      const action = document.createElement("button");
      action.className = "rs-view";
      action.textContent = "Посмотреть";
      action.onclick = () => {
        if (dialog.isConnected && !dialog.open) {
          const details = text.closest("details");
          if (details) details.open = true;
          dialog.showModal();
        }
        action.remove();
      };
      document.querySelector("[data-toasts] .toast")?.append(action);
    }
  } else {
    if (!dialog.open) dialog.showModal();
    const target = link ? dialog.querySelector<HTMLElement>("small")! : text;
    if (link) target.textContent = url;
    const details = target.closest("details");
    if (details) details.open = true;
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    dialog.querySelector('[role="status"]')!.textContent =
      "Скопируй выделенный текст вручную.";
  }
}
function bindCards() {
  for (const card of document.querySelectorAll<HTMLElement>(".rs-card")) {
    const dialog = card.querySelector("dialog")!;
    bindDialog(dialog);
    const help = card.querySelector<HTMLButtonElement>(".rs-help");
    if (help) bindTip(help, card.querySelector<HTMLElement>(".rs-tip")!);
    card.onclick = (e) => {
      const b =
        e.target instanceof Element
          ? e.target.closest<HTMLButtonElement>("button[data-rs]")
          : null;
      if (!b) return;
      switch (b.dataset.rs) {
        case "preview":
          dialog.showModal();
          break;
        case "close":
          dialog.close();
          break;
        case "save":
          toggleSaved(card, b).catch(() =>
            toast("Не удалось изменить закладку."),
          );
          break;
        case "link":
        case "example":
        case "copy":
          copyResource(card, dialog, b.dataset.rs).catch(() =>
            toast("Не удалось скопировать текст."),
          );
          break;
      }
    };
  }
}
bindCards();
document.addEventListener("cabinet:visit", bindCards);
document.addEventListener("cabinet:filter", bindCards);
document.addEventListener(
  "scroll",
  (e) => {
    if (!(e.target instanceof Element && e.target.closest(".rs-tip")))
      document
        .querySelector<HTMLElement>(".rs-tip:popover-open")
        ?.hidePopover();
  },
  true,
);

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const field = event.target
    .closest("[data-copy-resources]")
    ?.parentElement?.querySelector<HTMLTextAreaElement>(
      "[data-resource-bundle]",
    );
  if (!field) return;
  copyText(field.value)
    .then((ok) => {
      if (ok) toast("Инструкции скопированы");
      else {
        field.hidden = false;
        field.focus();
        field.select();
        toast("Скопируй выделенный текст вручную.");
      }
    })
    .catch(() => toast("Не удалось скопировать текст."));
});
