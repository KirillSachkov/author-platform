// A member outside the community sees one window a day, on any page of the site.
const key = "club-window";
const endpoint = "/api/v1/community/club/";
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
    const response = await fetch(endpoint + button.dataset.windowJoin, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw new Error();
    const { url } = (await response.json()) as { url?: string };
    dialog.close();
    if (url && /^https:\/\/t\.me\/\+[\w-]+$/.test(url)) location.assign(url);
  } catch {
    message.textContent = "Не удалось получить приглашение. Попробуй ещё раз.";
  } finally {
    button.disabled = false;
  }
}

function open(html: string) {
  document.body.insertAdjacentHTML("beforeend", html);
  const dialog = document.querySelector<HTMLDialogElement>(".club-window");
  if (!dialog) return;
  dialog.addEventListener("close", () => dialog.remove());
  // Escape and the way back on a phone.
  dialog.addEventListener("cancel", rest);
  dialog.addEventListener("click", ({ target }) => {
    if (!(target instanceof Element)) return;
    if (target === dialog || target.closest("[data-window-later]")) {
      rest();
      dialog.close();
    }
    const button = target.closest<HTMLButtonElement>("[data-window-join]");
    if (button) join(dialog, button).catch(() => dialog.close());
  });
  dialog.showModal();
}

let busy = false;
async function visit() {
  if (busy || !marked() || resting()) return;
  busy = true;
  try {
    const response = await fetch(endpoint + "window", { cache: "no-store" });
    // Joined already, or there is no community. Ask again tomorrow.
    if (response.status === 204) rest();
    if (response.status !== 200) return;
    const html = await response.text();
    // The reader may have gone to a lesson or opened something meanwhile.
    if (marked() && !document.querySelector("dialog[open]")) open(html);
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
}
