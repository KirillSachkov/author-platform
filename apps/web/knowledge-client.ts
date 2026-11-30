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
      if (
        document.querySelector(".knowledge-grid") ||
        location.pathname === "/"
      ) {
        location.reload();
        return;
      }
      button.setAttribute("aria-pressed", String(saved));
      button.textContent = saved ? "Убрать из сохранённых" : "Сохранить";
    } catch {
      let notice = button.parentElement?.querySelector("[data-bookmark-error]");
      if (!notice) {
        notice = document.createElement("p");
        notice.setAttribute("role", "alert");
        notice.setAttribute("data-bookmark-error", "");
        button.after(notice);
      }
      notice.textContent = "Не удалось изменить закладку. Попробуй ещё раз.";
    } finally {
      button.disabled = false;
    }
  };
}
