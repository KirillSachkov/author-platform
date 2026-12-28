// A material that stands alone: its text can be copied, and a page opened by the link of
// the bot reports that it was shown.
import { copyText } from "./copy-text.js";

function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest("[data-copy-delivery]")
      : null;
  const text = document.querySelector<HTMLTextAreaElement>(
    "[data-delivery-text]",
  );
  if (button && text) copy(text).catch(() => undefined);
});
async function copy(text: HTMLTextAreaElement) {
  if (await copyText(text.value)) {
    text.hidden = true;
    notify("Скопировано");
    return;
  }
  // The browser may refuse the clipboard, then the reader copies the text by hand.
  text.hidden = false;
  text.focus();
  text.select();
  notify("Выделенный текст можно скопировать вручную.");
}
function opened() {
  if (document.visibilityState !== "visible") return;
  document.removeEventListener("visibilitychange", opened);
  void fetch("/api/v1" + location.pathname + "/opened", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    keepalive: true,
  }).catch(() => undefined);
}
if (document.querySelector("[data-delivered]")) {
  document.addEventListener("visibilitychange", opened);
  opened();
}
