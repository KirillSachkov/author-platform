// Both kinds of resource recheck access on each opening, before showing any text.
export function mountPreview(load: () => Promise<string>, revision = () => 0) {
  const plain = document.querySelector<HTMLButtonElement>("[data-preview]");
  const more = document.querySelector<HTMLButtonElement>(".rs-more > button");
  const trigger = plain ?? more;
  if (!trigger) return;
  const dialog = document.querySelector<HTMLDialogElement>(".rs-preview")!;
  const field = dialog.querySelector<HTMLElement>("[data-agent]")!;
  const status = document.querySelector<HTMLElement>(
    '.rs-detail > [role="status"],.tl-hand > [role="status"]',
  )!;
  const close = more ? mountMenu(more, open) : () => undefined;
  if (plain) plain.onclick = open;
  function open() {
    if (trigger!.hasAttribute("aria-disabled")) return;
    trigger!.setAttribute("aria-disabled", "true");
    status.textContent = "Проверяем доступ…";
    const opened = revision();
    void load()
      .then((text) => {
        if (!dialog.isConnected || opened !== revision()) return;
        status.textContent = "";
        field.textContent = text;
        field.scrollTop = 0;
        dialog.showModal();
      })
      .catch(() => {
        if (opened !== revision()) return;
        status.textContent =
          "Не удалось подтвердить доступ и актуальность. Обнови страницу.";
      })
      .finally(() => trigger!.removeAttribute("aria-disabled"));
  }
  dialog.onclose = () => {
    if (dialog.closest("[data-target]")) field.textContent = "";
    trigger.focus({ preventScroll: true });
  };
  window.addEventListener("pagehide", () => {
    close();
    dialog.close();
  });
}

function mountMenu(trigger: HTMLButtonElement, choose: () => void) {
  const menu = document.querySelector<HTMLElement>("#rs-options")!;
  const option = menu.querySelector("button")!;
  const close = () => {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };
  trigger.onclick = () => {
    if (trigger.hasAttribute("aria-disabled")) return;
    if (!menu.hidden) return close();
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    option.focus();
  };
  const closeOutside = (event: Event) => {
    if (event.target instanceof Element && !event.target.closest(".rs-more"))
      close();
  };
  document.addEventListener("click", closeOutside);
  document.addEventListener("focusin", closeOutside);
  trigger.parentElement!.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      trigger.focus();
    }
  });
  option.onclick = () => {
    close();
    trigger.focus();
    choose();
  };
  return close;
}
