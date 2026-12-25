// A material the bot delivered: the page reports that it was shown and copies its text.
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
  if (button && text)
    copy(text).catch(() => {
      // The browser may refuse the clipboard, then the reader copies the text by hand.
      text.hidden = false;
      text.focus();
      text.select();
      notify("Выделенный текст можно скопировать вручную.");
    });
});
async function copy(text: HTMLTextAreaElement) {
  await navigator.clipboard.writeText(text.value);
  text.hidden = true;
  notify("Скопировано");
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
document.addEventListener("visibilitychange", opened);
opened();
export {};
