const panel = document.querySelector<HTMLElement>("[data-community]");
const message = document.querySelector<HTMLElement>("[data-community-message]");
if (panel && message) {
  const scope = panel.dataset.community ?? "";
  const endpoint = "/api/v1/community/" + scope;
  let busy = false;
  // The reader's own choice survives the next check of the steps.
  let opened: boolean | undefined;
  function applyOpened() {
    if (opened === undefined || !panel) return;
    for (const [name, shown] of [
      ["open", opened],
      ["closed", !opened],
    ] as const) {
      const part = panel.querySelector<HTMLElement>(`[data-about-${name}]`);
      if (part) part.hidden = !shown;
    }
  }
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
        const first = panel.dataset.rendered === undefined;
        panel.innerHTML = html;
        panel.dataset.rendered = html;
        applyOpened();
        if (first && location.hash === "#community") panel.scrollIntoView();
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
  function rememberWelcome() {
    const seen =
      /(?:^|;\s*)welcome_seen=([\w.-]*)/.exec(document.cookie)?.[1] ?? "";
    const kept = [scope, ...seen.split(".").filter((v) => v && v !== scope)];
    document.cookie = `welcome_seen=${kept.slice(0, 30).join(".")}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }
  const clicked = async (event: Event) => {
    const { target } = event;
    if (!(target instanceof Element) || !panel) return;
    if (target.closest("[data-welcome]")) {
      rememberWelcome();
      window.setTimeout(update, 0);
      return;
    }
    const button = target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-about-toggle")) {
      opened = button.getAttribute("aria-expanded") !== "true";
      applyOpened();
      panel
        .querySelector<HTMLElement>(
          `[data-about-${opened ? "open" : "closed"}] [data-about-toggle]`,
        )
        ?.focus({ preventScroll: true });
      return;
    }
    if (button.hasAttribute("data-need-telegram")) {
      document.dispatchEvent(
        new CustomEvent("cabinet-toast", {
          detail: "Сначала подключи Telegram",
        }),
      );
      return;
    }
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
