const text = document.querySelector("textarea")!;
const status = document.querySelector("output")!;
const share = document.querySelector<HTMLButtonElement>("#share")!;
function manual() {
  status.value = "Выделенный текст можно скопировать вручную.";
  text.hidden = false;
  text.focus();
  text.select();
}
document.querySelector<HTMLButtonElement>("#copy")!.onclick = async () => {
  try {
    await navigator.clipboard.writeText(text.value);
    status.value = "Скопировано";
    text.hidden = true;
  } catch {
    manual();
  }
};
if (typeof navigator.share === "function") {
  share.hidden = false;
  share.onclick = async () => {
    try {
      await navigator.share({ text: text.value });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        manual();
    }
  };
}
export {};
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
