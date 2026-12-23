// PROTOTYPE, throw away.
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const open = event.target.closest<HTMLElement>("[data-open]");
  if (open) {
    const dialog = document.getElementById(open.dataset.open!);
    if (dialog instanceof HTMLDialogElement) dialog.showModal();
    if (open.dataset.open === "terms") terms().catch(() => undefined);
    return;
  }
  const close = event.target.closest("[data-close]");
  if (close || event.target instanceof HTMLDialogElement)
    event.target.closest("dialog")?.close();
  const tab = event.target.closest<HTMLElement>("[data-tab]");
  if (tab) {
    for (const other of document.querySelectorAll<HTMLElement>("[data-tab]"))
      other.setAttribute("aria-selected", String(other === tab));
    for (const panel of document.querySelectorAll<HTMLElement>("[data-panel]"))
      panel.hidden = panel.dataset.panel !== tab.dataset.tab;
  }
});
document.addEventListener("change", (event) => {
  const { target } = event;
  if (target instanceof HTMLInputElement && target.name === "offer")
    for (const place of document.querySelectorAll("[data-choice]"))
      place.textContent = target.dataset.label ?? "";
});
document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;
  const key = { ArrowLeft: "[data-prev]", ArrowRight: "[data-next]" }[
    event.key
  ];
  if (key) document.querySelector<HTMLElement>(key)?.click();
});
async function terms() {
  const place = document.querySelector("[data-terms]");
  if (!place) return;
  const reply = await fetch("/club-terms");
  const page = new DOMParser().parseFromString(await reply.text(), "text/html");
  const article = page.querySelector(".club-document");
  article?.querySelector("h1")?.remove();
  place.innerHTML =
    article?.innerHTML ??
    [
      "<p><i>Пример для стенда. Настоящий текст берётся из опубликованных условий.</i></p>",
      "<section><h3>Что входит</h3><p>Курсы, записи эфиров и закрытая группа на оплаченный срок.</p></section>",
      "<section><h3>Автопродление</h3><p>Включается только с отдельного согласия. Отключить можно в кабинете.</p></section>",
      "<section><h3>Возврат</h3><p>Порядок и сроки возврата.</p></section>",
      "<section><h3>Продавец</h3><p>Реквизиты и контакты.</p></section>",
    ].join("");
}
