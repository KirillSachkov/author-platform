// Bookmarks created before bot files moved to Received still use a bare fragment.
function restoreFileLink() {
  if (
    location.pathname === "/courses/library" &&
    !location.search &&
    /^#file-[a-f0-9]{64}$/.test(location.hash)
  )
    location.replace("?filter=received" + location.hash);
}
restoreFileLink();
window.addEventListener("hashchange", restoreFileLink);
document.addEventListener("cabinet:visit", restoreFileLink);

function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-bookmark]")
      : null;
  if (button && !button.disabled)
    toggleBookmark(button).catch(() => {
      if (button.isConnected)
        notify("Не удалось изменить закладку. Попробуй ещё раз.");
    });
});
async function toggleBookmark(button: HTMLButtonElement) {
  button.disabled = true;
  const saved = button.getAttribute("aria-pressed") !== "true";
  try {
    const response = await fetch(
      "/api/v1/lessons/" + button.dataset.bookmark + "/bookmark",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saved }),
      },
    );
    if (!response.ok) throw new Error();
    if (!button.isConnected) return;
    // A lesson has the same action above and below the text.
    for (const same of document.querySelectorAll<HTMLElement>(
      `button[data-bookmark="${CSS.escape(button.dataset.bookmark ?? "")}"]`,
    )) {
      same.setAttribute("aria-pressed", String(saved));
      same.classList.toggle("on", saved);
      const label = same.querySelector("[data-label]");
      if (label) label.textContent = saved ? "Сохранено" : "Сохранить";
      else
        same.setAttribute(
          "aria-label",
          saved ? "Убрать из сохранённого" : "Сохранить",
        );
    }
    button.dispatchEvent(new Event("bookmark-change", { bubbles: true }));
    notify(
      saved
        ? "Сохранено · на Главной в «Мои материалы»"
        : "Убрано из сохранённого",
    );
  } finally {
    button.disabled = false;
  }
}
export {};
