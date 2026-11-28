const feedback = document.querySelector<HTMLElement>('[role="status"]');
async function post(route: string, body: unknown) {
  const r = await fetch("/api/v1/commerce/" + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    sessionStorage.setItem("commerce-return", location.pathname);
    location.assign("/account");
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

const login = document.querySelector<HTMLAnchorElement>("a[data-return]");
login?.addEventListener("click", () =>
  sessionStorage.setItem("commerce-return", location.pathname),
);
