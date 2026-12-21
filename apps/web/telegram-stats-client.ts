const search = document.querySelector<HTMLInputElement>("#tg-search")!;
const kind = document.querySelector<HTMLSelectElement>("#tg-kind")!;
const cards = Array.from(document.querySelectorAll<HTMLElement>(".tg-stat"));
function filter() {
  const term = search.value.trim().toLowerCase();
  let found = false;
  for (const card of cards) {
    const text = Array.from(card.querySelectorAll("h2,.tg-preview,div.fine"))
      .map((el) => el.textContent)
      .join(" ");
    card.hidden =
      !!(kind.value && kind.value !== card.dataset.kind) ||
      !text.toLowerCase().includes(term);
    if (!card.hidden) found = true;
  }
  document.querySelector<HTMLElement>("#tg-empty")!.hidden = found;
}
search.addEventListener("input", filter);
kind.addEventListener("change", filter);
filter();
export {};
