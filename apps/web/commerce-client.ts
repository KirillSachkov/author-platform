import { commerceDestination } from "./entry-route.js";

const feedback = document.querySelector<HTMLElement>("#commerce-feedback");
async function post(route: string, body: unknown) {
  const r = await fetch("/api/v1/commerce/" + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    const destination =
      commerceDestination(location.pathname + location.search) ??
      location.pathname;
    location.assign("/account?returnTo=" + encodeURIComponent(destination));
    throw Error("Войди в кабинет.");
  }
  if (!r.ok) throw Error("Проверь состояние заказа в разделе «Мои покупки».");
  return (await r.json()) as Record<string, unknown>;
}
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-offer],form[data-order]",
)) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (!button || button.disabled) return;
    button.disabled = true;
    void (async () => {
      let order = form.dataset.order;
      const id = form.dataset.offer;
      if (!order && id) {
        const key = "checkout-" + id;
        order = sessionStorage.getItem(key) ?? crypto.randomUUID();
        sessionStorage.setItem(key, order);
        await post("orders", { id: order, offer: id });
      }
      const consent = form.querySelector<HTMLInputElement>(
        'input[name="consent"]',
      );
      const r = await post("attempts", {
        ...(consent?.checked
          ? {
              consent: {
                mode: "monthly-card",
                amount: Number(consent.dataset.amount),
                nextDate: consent.dataset.date,
              },
            }
          : {}),
        order,
        connection: form.querySelector("select")?.value,
      });
      if (typeof r.url !== "string" || new URL(r.url).protocol !== "https:")
        throw Error("Адрес банка недоступен.");
      if (id) sessionStorage.removeItem("checkout-" + id);
      location.assign(r.url);
    })().catch((e: unknown) => {
      if (feedback)
        feedback.textContent =
          e instanceof Error ? e.message : "Оплата временно недоступна.";
      button.disabled = false;
    });
  });
}

const check = document.querySelector<HTMLAnchorElement>("[data-payment-order]");
if (check) {
  const started = Date.now();
  const maxDuration = 120000;
  let checking = false;
  const timer = window.setInterval(refresh, 3000);
  document.addEventListener("visibilitychange", refresh);

  function stop() {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  }

  function refresh() {
    if (Date.now() - started >= maxDuration) {
      stop();
      return;
    }
    if (!checking && !document.hidden && check) {
      checkPayment(check).catch(() => undefined);
    }
  }

  async function checkPayment(link: HTMLAnchorElement) {
    checking = true;
    try {
      const response = await fetch(
        "/api/v1/commerce/orders/" + link.dataset.paymentOrder + "/status",
        { cache: "no-store", signal: AbortSignal.timeout(8000) },
      );
      if (response.status === 401 || response.status === 404) {
        stop();
        location.replace(link.href);
        return;
      }
      if (!response.ok) throw new Error();
      const status: unknown = await response.json();
      if (
        !status ||
        typeof status !== "object" ||
        !("state" in status) ||
        typeof status.state !== "string" ||
        ![
          "awaiting",
          "unknown",
          "failed",
          "paid",
          "issued",
          "refunded",
        ].includes(status.state)
      )
        throw new Error();
      if (status.state !== link.dataset.paymentState) {
        stop();
        location.replace(link.href);
      } else if (feedback) {
        feedback.textContent = "";
      }
    } catch {
      if (feedback)
        feedback.textContent =
          "Не удалось проверить статус. Попробуй проверить вручную.";
    } finally {
      checking = false;
    }
  }
}
