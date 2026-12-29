import { invitationFailed, requestInvitation } from "./community-invite.js";
import { bindDialog } from "./dialog-client.js";

// A member outside the community sees one window a day, on any page of the site.
const key = "club-window";
// While Telegram is silent, the next pages do not ask it again at once.
const pause = 10 * 60 * 1000;
let silentUntil = 0;
// The day of the reader, as they count it.
const today = () => new Date().toLocaleDateString("sv");
let snoozed = "";
function rest() {
  snoozed = today();
  try {
    localStorage.setItem(key, snoozed);
  } catch {
    // Without storage the window waits until the page is loaded again.
  }
}
function resting() {
  try {
    return (localStorage.getItem(key) ?? snoozed) === today();
  } catch {
    return snoozed === today();
  }
}
const marked = () => !!document.querySelector("[data-club-window]");

async function join(dialog: HTMLDialogElement, button: HTMLButtonElement) {
  const message = dialog.querySelector('[role="status"]')!;
  button.disabled = true;
  message.textContent = "";
  try {
    const url = await requestInvitation(
      "club",
      button.dataset.windowJoin ?? "",
    );
    // The reader has closed the window or gone to another page meanwhile.
    if (!dialog.open) return;
    dialog.close();
    if (url) location.assign(url);
  } catch {
    message.textContent = invitationFailed;
  } finally {
    button.disabled = false;
  }
}

function open(html: string) {
  document.body.insertAdjacentHTML("beforeend", html);
  const dialog = document.querySelector<HTMLDialogElement>(".club-window");
  if (!dialog) return;
  bindDialog(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", ({ target }) => {
    if (!(target instanceof Element)) return;
    if (target.closest("[data-window-later]")) dialog.close();
    const button = target.closest<HTMLButtonElement>("[data-window-join]");
    if (button) join(dialog, button).catch(() => dialog.close());
  });
  dialog.showModal();
  dialog.focus();
  rest();
}

let busy = false;
async function visit() {
  if (busy || !marked() || resting() || Date.now() < silentUntil) return;
  busy = true;
  try {
    const response = await fetch("/api/v1/community/club/window", {
      cache: "no-store",
    });
    // Joined already, or there is no community. Ask again tomorrow.
    if (response.status === 204) rest();
    else if (response.status !== 200) silentUntil = Date.now() + pause;
    else {
      const html = await response.text();
      // The reader may have gone to a lesson or opened something meanwhile.
      if (marked() && !document.querySelector("dialog[open]")) open(html);
    }
  } finally {
    busy = false;
  }
}
const check = () => {
  visit().catch(() => {
    // The page works without this reminder.
  });
};
export function startClubWindow() {
  check();
  document.addEventListener("cabinet:visit", check);
  // The way back on a phone leads to another page, not to the window over it.
  document.addEventListener("cabinet:before-visit", () =>
    document.querySelector<HTMLDialogElement>(".club-window")?.close(),
  );
}
