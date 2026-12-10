function notify(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("button[data-reminder]")
      : null;
  if (!button) return;
  if (button.disabled) return;
  const enabled = button.getAttribute("aria-pressed") !== "true";
  button.disabled = true;
  fetch("/api/v1/courses/live/" + button.dataset.reminder + "/reminder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  })
    .then((reply) => {
      if (!reply.ok) throw new Error();
      if (!button.isConnected) return;
      button.setAttribute("aria-pressed", String(enabled));
      button.classList.toggle("on", enabled);
      const label = button.querySelector("[data-label]");
      if (label) label.textContent = enabled ? "Напомню" : "Напомнить";
      notify(
        enabled
          ? "Напомним в Telegram за час до начала"
          : "Напоминание выключено",
      );
    })
    .catch(() => {
      if (button.isConnected)
        notify("Не удалось изменить напоминание. Повтори попытку.");
    })
    .finally(() => {
      button.disabled = false;
    });
});
export {};
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-live]",
)) {
  const operationId = crypto.randomUUID();
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (form.inert) return;
    form.inert = true;
    const data = new FormData(form),
      action = form.dataset.live,
      id = form.dataset.id ?? operationId;
    const command: Record<string, unknown> = { action, id };
    let path = "/api/v1/courses";
    let payload: unknown = { action: "live", command };
    try {
      if (action === "reminder") {
        path += "/live/" + id + "/reminder";
        payload = { enabled: data.get("enabled") === "true" };
      } else {
        if (action === "schedule") {
          const scope = data.get("scope");
          command.audience =
            scope === "club"
              ? { club: true }
              : { courseId: data.get("course") };
        } else command.version = Number(form.dataset.version);
        if (action === "schedule" || action === "reschedule") {
          command.title = data.get("title");
          const day = data.get("day");
          const time = data.get("time");
          if (typeof day !== "string" || typeof time !== "string")
            throw new Error("Укажи время встречи.");
          command.at = new Date(`${day}T${time}:00+03:00`).toISOString();
          command.link = data.get("link");
        }
        if (action === "announce" || action === "start")
          command.notify = data.has("notify");
        if (action === "record")
          command.materials = [
            ...new Set([data.get("recording"), ...data.getAll("extra")]),
          ];
      }
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "Расписание изменилось. Обнови страницу и проверь время и версию эфира."
            : "Действие недоступно. Проверь данные и доступ.",
        );
      location.assign("/author/live/" + id);
    } catch (error) {
      const status = document.querySelector('[role="status"]');
      if (status)
        status.textContent =
          error instanceof Error ? error.message : "Не удалось сохранить.";
      form.inert = false;
    }
  };
}
