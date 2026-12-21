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
  if (
    !document.querySelector("[data-view-switch]:not([data-view-switch=''])")
  ) {
    const hidden =
      /(?:^|;\s*)hidden_news=([a-f0-9.-]*)/.exec(document.cookie)?.[1] ?? "";
    const kept = [id, ...hidden.split(".").filter((v) => v && v !== id)];
    document.cookie = `hidden_news=${kept.slice(0, 30).join(".")}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }
  card.classList.add("out");
  window.setTimeout(() => card.remove(), 220);
});
export {};

function filterLibrary(library: Element, filter: string) {
  for (const button of library.querySelectorAll<HTMLElement>("[data-library]"))
    button.setAttribute(
      "aria-pressed",
      String(filter === button.dataset.library),
    );
  let count = 0;
  for (const item of library.querySelectorAll<HTMLElement>(".libItem")) {
    const visible =
      filter === "saved"
        ? item.querySelector('.libMark[aria-pressed="true"]')
        : filter === "received"
          ? item.dataset.received === "true"
          : item.dataset.latest === "true";
    item.hidden = !visible;
    if (visible) count++;
  }
  library.querySelector<HTMLElement>(".empty")!.hidden = count > 0;
}
document.addEventListener("bookmark-change", (event) => {
  if (!(event.target instanceof Element)) return;
  const library = event.target.closest(".libraryBlock");
  if (library?.querySelector('[data-library="saved"][aria-pressed="true"]'))
    filterLibrary(library, "saved");
});
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>(
    "#islands [data-library],#islands [data-shift]",
  );
  if (!button) return;
  if (button.dataset.library)
    filterLibrary(button.closest(".libraryBlock")!, button.dataset.library);
  if (button.dataset.shift) {
    const shelf = button
      .closest(".replay")!
      .querySelector<HTMLElement>(".ishelf")!;
    if (button.dataset.shift === "1") shelf.append(shelf.firstElementChild!);
    else shelf.prepend(shelf.lastElementChild!);
    shelf
      .querySelectorAll<HTMLElement>(".itile")
      .forEach((tile, i) => (tile.hidden = i >= Number(shelf.dataset.visible)));
  }
});

// Another tab can sign out or change the club role while this page is hidden.
async function refreshRole() {
  const page = document.querySelector<HTMLElement>("[data-home-role]");
  if (
    !page ||
    document.hidden ||
    document.querySelector("[data-view-switch]:not([data-view-switch=''])")
  )
    return;
  const response = await fetch("/", {
    headers: { "X-Home-Role": "1" },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const role = await response.text();
  if (page.isConnected && role !== page.dataset.homeRole) location.reload();
}
function updateRole() {
  refreshRole().catch(() => {
    // A temporary connection failure does not establish a role change.
  });
}
document.addEventListener("visibilitychange", updateRole);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) updateRole();
});
