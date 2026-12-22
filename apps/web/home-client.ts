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
    "#islands [data-library]",
  );
  if (button?.dataset.library)
    filterLibrary(button.closest(".libraryBlock")!, button.dataset.library);
});

// Another tab can sign out or change the club role while this page is hidden.
async function refreshRole() {
  const page = document.querySelector<HTMLElement>("[data-home-role]");
  if (!page || document.hidden) return;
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
