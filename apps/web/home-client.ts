// A closed announcement stays hidden in this browser.
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-hide-news]")
      : null;
  if (!button) return;
  const id = button.dataset.hideNews;
  const card = button.closest(".anDc");
  if (!id || !card) return;
  const hidden =
    /(?:^|;\s*)hidden_news=([a-f0-9.-]*)/.exec(document.cookie)?.[1] ?? "";
  const kept = [id, ...hidden.split(".").filter((v) => v && v !== id)];
  document.cookie = `hidden_news=${kept.slice(0, 30).join(".")}; Path=/; Max-Age=31536000; SameSite=Lax`;
  card.classList.add("out");
  window.setTimeout(() => card.remove(), 220);
});
export {};
