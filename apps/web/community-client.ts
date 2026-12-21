let mounted: HTMLElement | null = null;
let listeners: AbortController | undefined;

function visit() {
  const panel = document.querySelector<HTMLElement>("[data-community]");
  if (panel === mounted) return;
  listeners?.abort();
  mounted = panel;
  const message = document.querySelector<HTMLElement>(
    "[data-community-message]",
  );
  if (!panel || !message) return;
  listeners = new AbortController();
  watchCommunity(panel, message, listeners.signal);
}
function watchCommunity(
  panel: HTMLElement,
  message: HTMLElement,
  signal: AbortSignal,
) {
  const scope = panel.dataset.community ?? "";
  const endpoint = "/api/v1/community/" + scope;
  let busy = false;
  // The reader's own choice survives the next check of the steps.
  let opened: boolean | undefined;
  const card = panel.closest<HTMLElement>(".clubPanel");
  const toggle = card?.querySelector<HTMLButtonElement>(".clubToggle");
  let complete = false;
  function syncCard() {
    if (!card || !toggle) return;
    if (panel.querySelector("[data-has-chat]"))
      card.querySelector(".clubAuthor")?.remove();
    const ready = !!panel.querySelector("[data-complete]");
    if (complete !== ready) opened = undefined;
    complete = ready;
    const quick = !!card.querySelector(".clubQuick");
    const expanded = opened ?? !(ready && quick);
    card.classList.toggle("folded", !expanded);
    toggle.hidden = !panel.querySelector(".clubSteps");
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute(
      "aria-label",
      expanded ? "Свернуть шаги" : "Развернуть шаги",
    );
    toggle.querySelector("span")!.textContent = expanded
      ? "Свернуть"
      : quick
        ? ""
        : "Показать шаги";
  }
  toggle?.addEventListener(
    "click",
    () => {
      opened = toggle.getAttribute("aria-expanded") !== "true";
      syncCard();
    },
    { signal },
  );
  syncCard();
  function applyOpened() {
    if (card) return syncCard();
    if (opened === undefined) return;
    for (const [name, shown] of [
      ["open", opened],
      ["closed", !opened],
    ] as const) {
      const part = panel.querySelector<HTMLElement>(`[data-about-${name}]`);
      if (part) part.hidden = !shown;
    }
  }
  async function refresh() {
    if (signal.aborted || busy || card?.hidden) return;
    busy = true;
    try {
      const res = await fetch(endpoint + "/steps", {
        cache: "no-store",
        headers: panel.closest(".clubPanel") ? { "X-Club-Widget": "1" } : {},
        signal,
      });
      if (res.status === 401) {
        panel.replaceChildren();
        if (card) card.hidden = true;
        delete panel.dataset.rendered;
        message.textContent = "";
        return;
      }
      if (!res.ok) throw new Error();
      const html = await res.text();

      if (signal.aborted) return;
      if (panel.dataset.rendered !== html) {
        const first = panel.dataset.rendered === undefined;
        panel.innerHTML = html;
        panel.dataset.rendered = html;
        const meter = panel
          .closest(".i-start")
          ?.querySelector<HTMLElement>(".meter");
        const counts =
          panel.querySelector<HTMLElement>("[data-total]")?.dataset;
        if (meter && counts && Number(counts.total) > 0) {
          meter.style.setProperty(
            "--pct",
            (100 * Number(counts.done)) / Number(counts.total) + "%",
          );
          meter.querySelector("b")!.textContent =
            counts.done + "/" + counts.total;
        }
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
    if (!(target instanceof Element)) return;
    if (target.closest("[data-welcome]")) {
      rememberWelcome();
      update();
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
        signal,
      });
      if (!res.ok) throw new Error();
      const reply: unknown = await res.json();
      if (signal.aborted) return;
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
  panel.addEventListener(
    "click",
    (event) => {
      clicked(event).catch(unavailable);
    },
    { signal },
  );
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) update();
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) update();
    },
    { signal },
  );
  const timer = window.setInterval(() => {
    if (!document.hidden) update();
  }, 15000);
  signal.addEventListener("abort", () => window.clearInterval(timer), {
    once: true,
  });
  if (!panel.hasAttribute("data-ready")) update();
  else panel.dataset.rendered = panel.innerHTML;
}
visit();
document.addEventListener("cabinet:visit", visit);
export {};
