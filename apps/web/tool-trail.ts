// «Назад» on a page of a tool returns exactly to the place it was opened from:
// the same list with its search, another tool or Home. The entry of the history
// remembers it, so a page opened by its address keeps the link of the server.
const key = "cabinet-tool-trail";
const toolPath =
  /^\/(?:club-library\/(?:set|collection)\/|courses\/resources\/[0-9a-f-]{36}$)/;

interface From {
  label: string;
  path: string;
}
function cameFrom() {
  const state = history.state as { toolFrom?: From } | null;
  return state?.toolFrom;
}
const thisPlace = (): From => ({
  path: location.pathname + location.search,
  label:
    document.querySelector("main h1")?.firstChild?.textContent?.trim() ?? "",
});

/** The key under which the shell is told which page to scroll back. */
export function startToolTrail(returnKey: string) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? "null") as {
      to: string;
      from: From;
    } | null;
    sessionStorage.removeItem(key);
    if (kept?.to === location.pathname + location.search)
      history.replaceState({ ...history.state, toolFrom: kept.from }, "");
  } catch {
    // Browser storage may be disabled.
  }
  const back = document.querySelector<HTMLElement>("[data-tool-back]");
  const from = cameFrom();
  if (back && from?.label) {
    back.title = "Назад: " + from.label;
    back.setAttribute("aria-label", back.title);
  }
  document.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (
      !link ||
      event.defaultPrevented ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      link.target ||
      link.origin !== location.origin
    )
      return;
    if (link.hasAttribute("data-tool-back")) {
      const place = cameFrom();
      if (!place) return;
      event.preventDefault();
      try {
        sessionStorage.setItem(returnKey, place.path);
      } catch {
        // Browser storage may be disabled.
      }
      history.back();
      return;
    }
    if (!toolPath.test(link.pathname) || link.pathname === location.pathname)
      return;
    // A neighbour takes the place of this page, and the way back stays the same.
    const sibling = link.hasAttribute("data-sibling");
    try {
      const place = sibling ? cameFrom() : thisPlace();
      if (place)
        sessionStorage.setItem(
          key,
          JSON.stringify({ to: link.pathname + link.search, from: place }),
        );
    } catch {
      // Browser storage may be disabled.
    }
    if (sibling) {
      event.preventDefault();
      location.replace(link.href);
    }
  });
}
