// Both kinds of resource recheck access on each opening, before showing any text.
export function mountPreview(load: () => Promise<string>) {
  const trigger =
    document.querySelector<HTMLButtonElement>(".rs-more > button");
  if (!trigger) return;
  const menu = document.querySelector<HTMLElement>("#rs-options")!;
  const option = menu.querySelector("button")!;
  const dialog = document.querySelector<HTMLDialogElement>(".rs-preview")!;
  const field = dialog.querySelector<HTMLElement>("[data-agent]")!;
  const status = document.querySelector<HTMLElement>(
    '.rs-detail > [role="status"]',
  )!;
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
  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && !event.target.closest(".rs-more"))
      close();
  });
  document.addEventListener("focusin", (event) => {
    if (event.target instanceof Element && !event.target.closest(".rs-more"))
      close();
  });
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
    trigger.setAttribute("aria-disabled", "true");
    status.textContent = "Проверяем доступ…";
    void load()
      .then((text) => {
        if (!dialog.isConnected) return;
        status.textContent = "";
        field.textContent = text;
        field.scrollTop = 0;
        dialog.showModal();
      })
      .catch(() => {
        status.textContent =
          "Не удалось подтвердить доступ и актуальность. Обнови страницу.";
      })
      .finally(() => trigger.removeAttribute("aria-disabled"));
  };
  dialog.onclose = () => {
    if (dialog.closest("[data-target]")) field.textContent = "";
    trigger.focus({ preventScroll: true });
  };
  window.addEventListener("pagehide", () => {
    close();
    dialog.close();
  });
}
