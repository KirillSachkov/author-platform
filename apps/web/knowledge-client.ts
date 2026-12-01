function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "button[data-bookmark]",
)) {
  button.onclick = async () => {
    if (button.disabled) return;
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
      notify(
        saved
          ? "Сохранено · на Главной в «Мои материалы»"
          : "Убрано из сохранённого",
      );
    } catch {
      notify("Не удалось изменить закладку. Попробуй ещё раз.");
    } finally {
      button.disabled = false;
    }
  };
}
export {};
