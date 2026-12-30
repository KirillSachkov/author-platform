import { prepareAgreement } from "./club-agreement-client.js";
import { normalizedEmail } from "../../packages/contracts/identity.js";
import { commerceDestination } from "./entry-route.js";
import { bindWaitlist } from "./enrollment-client.js";

bindWaitlist();

class CheckoutError extends Error {}
function checkoutSignIn(order?: string) {
  const destination =
    (order && commerceDestination("/orders/" + order)) ||
    commerceDestination(location.pathname + location.search) ||
    location.pathname;
  return "/account?returnTo=" + encodeURIComponent(destination);
}
async function post(route: string, body: unknown, orderId?: string) {
  const r = await fetch("/api/v1/commerce/" + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    location.assign(checkoutSignIn(orderId));
    throw new CheckoutError("Войди в кабинет.");
  }
  const result: unknown = await r.json();
  if (
    r.status === 409 &&
    result &&
    typeof result === "object" &&
    "enrollmentChanged" in result &&
    result.enrollmentChanged === true
  ) {
    location.reload();
    throw new CheckoutError("Режим набора изменился.");
  }
  if (
    r.status === 409 &&
    result &&
    typeof result === "object" &&
    "existingAccess" in result &&
    result.existingAccess === true
  ) {
    location.reload();
    throw new CheckoutError("Курс уже доступен.");
  }
  if (
    r.status === 409 &&
    result &&
    typeof result === "object" &&
    "termsChanged" in result
  ) {
    if (orderId)
      location.assign(
        "/orders/" + encodeURIComponent(orderId) + "?terms=changed",
      );
    else location.reload();
    throw new CheckoutError("Проверь условия заказа и прими их ещё раз.");
  }
  if (
    r.status === 409 &&
    result &&
    typeof result === "object" &&
    "receiptChanged" in result
  )
    throw new CheckoutError(
      "В заказе уже указан другой контакт для чека. Проверь заказ в разделе «Мои покупки».",
    );
  // The order has moved on in another tab or at the bank: the page shows where it is now.
  if (r.status === 409 && body && typeof body === "object" && "resume" in body)
    location.reload();
  if (!r.ok)
    throw new CheckoutError(
      "Проверь состояние заказа в разделе «Мои покупки».",
    );
  return result as Record<string, unknown>;
}
async function paymentState(order: string) {
  const response = await fetch(
    "/api/v1/commerce/orders/" + encodeURIComponent(order) + "/status",
    { cache: "no-store", signal: AbortSignal.timeout(8000) },
  );
  if (response.status === 401) return null;
  if (response.status === 404) return "missing";
  if (!response.ok) throw new Error();
  const status: unknown = await response.json();
  if (
    !status ||
    typeof status !== "object" ||
    !("state" in status) ||
    typeof status.state !== "string" ||
    !["awaiting", "unknown", "failed", "paid", "issued", "refunded"].includes(
      status.state,
    )
  )
    throw new Error();
  return status.state;
}

function prepare(form: HTMLFormElement) {
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
  const label = button?.querySelector<HTMLElement>("[data-label]");
  const spinner = button?.querySelector<HTMLElement>(".pspin");
  const error = form.querySelector<HTMLElement>("[data-error]");
  const home = error?.previousElementSibling;
  if (error) error.id ||= "payment-error";
  const receipt = form.querySelector<HTMLInputElement>(
    '[name="receiptContact"]',
  );
  const documentProof = prepareAgreement(form);
  const consent = documentProof?.consent;
  const acceptance = documentProof?.acceptance;
  const purchase = form.querySelector<HTMLInputElement>(
    'input[name="purchaseAcceptance"]',
  );
  if (!button || !label || !spinner) return;
  const editOrderId = () =>
    /^#order-([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
  const caption = label.textContent ?? "";
  const wait = (busy: boolean) => {
    button.classList.toggle("busy", busy);
    button.setAttribute("aria-busy", String(busy));
    spinner.hidden = !busy;
    label.textContent = busy ? "Открываем оплату" : caption;
  };
  const fail = (message: string, field?: HTMLInputElement | null) => {
    if (error) {
      // The words stand under what they are about.
      (field?.closest("label") ?? home)?.after(error);
      error.textContent = message;
      error.hidden = !message;
    }
    for (const input of [receipt, acceptance, consent, purchase]) {
      const wrong = Boolean(message) && input === field;
      input?.classList.toggle("err", wrong);
      input?.setAttribute("aria-invalid", String(wrong));
      if (wrong && error?.id) input?.setAttribute("aria-describedby", error.id);
      else input?.removeAttribute("aria-describedby");
    }
    if (message) field?.focus();
  };
  receipt?.addEventListener("input", () => fail(""));
  purchase?.addEventListener("change", () => fail(""));
  acceptance?.addEventListener("change", () => fail(""));
  consent?.addEventListener("change", () => fail(""));
  const pay = async (contact: string | undefined) => {
    const displayError = await documentProof?.displayError();
    if (displayError) throw new CheckoutError(displayError);
    const confirmation = documentProof?.fields();
    if (documentProof && !confirmation)
      throw new CheckoutError("Проверь условия клуба и отметь согласие.");
    let order = form.dataset.order;
    const id = form.dataset.offer;
    const restore = form.dataset.restore;
    const key = "checkout-" + id + (restore ? "-" + restore : "");
    if (!order && id) {
      // Keep even a declined order for a late confirmation. After an account
      // switch the saved order may no longer belong to this buyer.
      // An explicit edit from purchase history also works in a clean tab.
      // The order endpoint checks both buyer and offer before changing it.
      const editing = editOrderId();
      const prior = editing ?? sessionStorage.getItem(key);
      const missing = prior && (await paymentState(prior)) === "missing";
      if (editing && missing)
        throw new CheckoutError("Заказ не найден в этом кабинете.");
      order = prior && !missing ? prior : crypto.randomUUID();
      // Keep new IDs across a lost response. An ID from the URL can belong
      // to another offer, so cache it only after the server checks the pair.
      if (!editing) sessionStorage.setItem(key, order);
      await post(
        "orders",
        { id: order, offer: id, receiptContact: contact, restore },
        editing,
      );
      if (editing) sessionStorage.setItem(key, order);
    }
    const resume = "resume" in form.dataset;
    const r = await post(
      "attempts",
      {
        ...(form.elements.namedItem("lifetimePurchase")
          ? { lifetimePurchase: true }
          : {}),
        ...(resume ? { resume: true } : {}),
        ...("once" in form.dataset ? { payOnce: true } : {}),
        ...(purchase?.checked ? { purchaseAcceptance: purchase.value } : {}),
        ...confirmation,
        order,
        receiptContact: contact,
        connection: form.querySelector<HTMLInputElement | HTMLSelectElement>(
          '[name="method"]',
        )?.value,
      },
      // The page opened again shows what became of the bank form.
      resume ? undefined : order,
    );
    if (typeof r.url !== "string" || new URL(r.url).protocol !== "https:")
      throw new CheckoutError("Адрес банка недоступен.");
    if (id) sessionStorage.removeItem(key);
    location.assign(r.url);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button.classList.contains("busy")) return;
    const contact = normalizedEmail.optional().safeParse(receipt?.value);
    if (!contact.success) {
      fail("Проверь почту", receipt);
      return;
    }
    if (purchase && !purchase.checked) {
      fail("Подтверди принятие оферты", purchase);
      return;
    }
    if (acceptance && !acceptance.checked) {
      fail("Подтверди принятие оферты клуба", acceptance);
      return;
    }
    if (consent && !consent.checked) {
      fail("Подтверди автопродление", consent);
      return;
    }
    fail("");
    if (form.dataset.preview) {
      location.assign(form.dataset.preview);
      return;
    }
    wait(true);
    pay(contact.data).catch((e: unknown) => {
      wait(false);
      fail(
        e instanceof CheckoutError
          ? e.message
          : "Нет связи. Проверь подключение и попробуй ещё раз.",
      );
    });
  });
  window.addEventListener("pageshow", () => wait(false));
}
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-offer],form[data-order]",
))
  prepare(form);

// The bank closes the unpaid form first. Only then does the order show the terms to accept.
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-close-form]",
)) {
  const button = form.querySelector<HTMLButtonElement>("button")!;
  const label = form.querySelector<HTMLElement>("[data-label]")!;
  const spinner = form.querySelector<HTMLElement>(".pspin")!;
  const error = form.querySelector<HTMLElement>("[data-error]")!;
  const caption = label.textContent;
  const wait = (busy: boolean) => {
    button.classList.toggle("busy", busy);
    button.setAttribute("aria-busy", String(busy));
    spinner.hidden = !busy;
    label.textContent = busy ? "Закрываем прежнюю оплату" : caption;
  };
  const close = async () => {
    const order = "/orders/" + encodeURIComponent(form.dataset.closeForm!);
    const reply = await fetch(
      "/api/v1/commerce" + order + "/close-form?plans=3",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    );
    if (reply.status === 401) {
      location.assign(checkoutSignIn(form.dataset.closeForm));
      return;
    }
    // The order has moved on in another tab or at the bank: the page shows where it is now.
    if (reply.status === 409) {
      location.assign(order);
      return;
    }
    if (!reply.ok) throw new Error();
    const { state } = (await reply.json()) as { state: string };
    if (state !== "awaiting") {
      location.assign(order);
      return;
    }
    wait(false);
    error.textContent =
      "Банк пока не закрыл прежнюю оплату. Попробуй позже: через некоторое время он закроет её сам.";
    error.hidden = false;
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button.classList.contains("busy")) return;
    error.hidden = true;
    wait(true);
    close().catch(() => {
      wait(false);
      error.textContent = "Нет ответа. Попробуй ещё раз.";
      error.hidden = false;
    });
  });
  window.addEventListener("pageshow", () => wait(false));
}

// A payment in progress moves on by itself.
const check = document.querySelector<HTMLAnchorElement>("[data-payment-order]");
if (check) {
  const started = Date.now();
  const maxDuration = 120000;
  const slowAfter = 12000;
  let checking = false;
  const timer = window.setInterval(tick, 3000);
  // Hours later the buyer opens the same tab and sees the state of that moment.
  document.addEventListener("visibilitychange", refresh);
  const views = [
    ...document.querySelectorAll<HTMLElement>("[data-payment-view]"),
  ];
  const view = (name: string) => {
    const wanted = views.some((v) => v.dataset.paymentView === name)
      ? name
      : "state";
    for (const part of views) part.hidden = part.dataset.paymentView !== wanted;
  };

  function stop() {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  }

  function tick() {
    if (Date.now() - started >= maxDuration) {
      window.clearInterval(timer);
      if (check) check.hidden = false;
    } else refresh();
  }

  function refresh() {
    if (!checking && !document.hidden && check) {
      checkPayment(check).catch(() => undefined);
    }
  }

  async function checkPayment(link: HTMLAnchorElement) {
    checking = true;
    try {
      const state = await paymentState(link.dataset.paymentOrder!);
      if (state !== link.dataset.paymentState) {
        stop();
        // Nothing is on its way any more, so the page has nothing to wait for.
        location.replace(
          state === "awaiting" ? link.href.replace(/\?.*$/, "") : link.href,
        );
      } else view(Date.now() - started > slowAfter ? "slow" : "state");
    } catch {
      view("offline");
    } finally {
      checking = false;
    }
  }
}
