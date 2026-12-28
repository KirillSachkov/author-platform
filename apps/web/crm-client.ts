// Opens a card over the list without losing the place in it. The addresses stay the same,
// so a card can be sent, reloaded and closed with the Back button.
const pane = () => document.querySelector<HTMLElement>("[data-drawer]");
let opener: HTMLElement | null = null;

async function show(address: string, remember: boolean) {
  const reply = await fetch(address);
  const page = new DOMParser().parseFromString(await reply.text(), "text/html");
  const drawer = page.querySelector("[data-drawer]");
  if (!reply.ok || !drawer) return location.assign(address);
  pane()?.remove();
  document.querySelector(".adm")!.append(drawer);
  if (remember) history.pushState({ card: true }, "", address);
  focus();
}
function focus() {
  document.querySelector<HTMLElement>("[data-drawer] [data-close]")?.focus();
}
function hide() {
  pane()?.remove();
  opener?.focus();
  opener = null;
}
document.addEventListener("click", (event) => {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>(
    "[data-person], [data-drawer] [data-close], .cr-veil",
  );
  if (!link) return;
  event.preventDefault();
  if (link.matches("[data-person]")) {
    opener = link;
    show(link.href, true).catch(() => location.assign(link.href));
  } else close(link.href);
});
function close(address: string) {
  if ((history.state as { card?: boolean } | null)?.card) history.back();
  else {
    history.replaceState(null, "", address);
    hide();
  }
}
document.addEventListener("keydown", (event) => {
  const drawer = pane();
  if (!drawer) return;
  if (event.key === "Escape")
    close(drawer.querySelector<HTMLAnchorElement>("[data-close]")!.href);
  if (event.key !== "Tab") return;
  // The page behind the card is out of reach until the card is closed.
  const stops = [
    ...drawer.querySelectorAll<HTMLElement>('a:not([tabindex="-1"]), button'),
  ];
  const last = stops.at(-1);
  if (event.shiftKey && document.activeElement === stops[0]) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    stops[0]?.focus();
  }
});
addEventListener("popstate", () => {
  if (new URL(location.href).searchParams.has("person"))
    show(location.href, false).catch(() => location.reload());
  else hide();
});
if (pane()) focus();
export {};
