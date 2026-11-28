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
  const unavailable = () => {
    message.textContent = "Пока не удалось проверить сообщества.";
  };
  const update = () => {
    refresh().catch(unavailable);
  };
  const clicked = async (event: Event) => {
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
  };
  panel.addEventListener("click", (event) => {
    clicked(event).catch(unavailable);
  });
  window.addEventListener("pageshow", update);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) update();
  });
  window.setInterval(() => {
    if (!document.hidden) update();
  }, 15000);
  update();
}
export {};
