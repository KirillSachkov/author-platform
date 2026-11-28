const panel = document.querySelector<HTMLElement>("[data-community]");
const message = document.querySelector<HTMLElement>("[data-community-message]");
if (panel && message) {
  const endpoint = "/api/v1/community/" + panel.dataset.community;
  let busy = false;
  async function refresh() {
    if (!panel || !message || busy) return;
    busy = true;
    try {
      const res = await fetch(endpoint + "/steps", { cache: "no-store" });
      if (res.status === 401) {
        panel.replaceChildren();
        delete panel.dataset.rendered;
        message.textContent = "";
        return;
      }
      if (!res.ok) throw new Error();
      const html = await res.text();
      if (panel.dataset.rendered !== html) {
        panel.innerHTML = html;
        panel.dataset.rendered = html;
      }
      message.textContent = "";
    } catch {
      message.textContent = "Пока не удалось проверить сообщества.";
    } finally {
      busy = false;
    }
  }
  panel.addEventListener("click", async (event) => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) return;
    if (!button.dataset.invite) {
      await refresh();
      return;
    }
    button.disabled = true;
    try {
      const res = await fetch(endpoint + "/" + button.dataset.invite, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error();
      const reply: unknown = await res.json();
      if (
        typeof reply === "object" &&
        reply !== null &&
        "url" in reply &&
        typeof reply.url === "string" &&
        /^https:\/\/t\.me\/\+[\w-]+$/.test(reply.url)
      )
        location.assign(reply.url);
      else await refresh();
    } catch {
      message.textContent =
        "Не удалось получить приглашение. Попробуй ещё раз.";
    } finally {
      button.disabled = false;
    }
  });
  window.addEventListener("pageshow", () => void refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh();
  });
  window.setInterval(() => {
    if (!document.hidden) void refresh();
  }, 15000);
  void refresh();
}
export {};
