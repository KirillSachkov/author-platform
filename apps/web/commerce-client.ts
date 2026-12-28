import { prepareAgreement } from "./club-agreement-client.js";
import { receiptContact } from "../../packages/contracts/receipt-contact.js";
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
    throw new CheckoutError(
      "Проверь условия заказа и прими показанную редакцию.",
    );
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
  if (!r.ok)
    throw new CheckoutError(
      "Проверь состояние заказа в разделе «Мои покупки».",
    );
  return result as Record<string, unknown>;
}
const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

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
  const email = form.querySelector<HTMLInputElement>('input[name="email"]');
  const receipt = form.querySelector<HTMLInputElement>(
    '[name="receiptContact"]',
  );
  const explainReceipt = () => {
    const caption = form.querySelector("[data-receipt-label]");
    const note = form.querySelector<HTMLElement>("#receipt-note");
    if (caption && receipt?.ariaLabel) caption.textContent = receipt.ariaLabel;
    if (note) note.hidden = false;
  };
  receipt?.addEventListener("focus", explainReceipt, { once: true });
  const documentProof = prepareAgreement(form);
  const consent = documentProof?.consent;
  const acceptance = documentProof?.acceptance;
  const purchase = form.querySelector<HTMLInputElement>(
    'input[name="purchaseAcceptance"]',
  );
  const signIn = form.querySelector<HTMLAnchorElement>("[data-sign-in]");
  if (!signIn && (!button || !label || !spinner)) return;
  const editOrderId = () =>
    /^#order-([a-f0-9-]{36})$/i.exec(location.hash)?.[1];
  if (signIn) {
    const refreshSignIn = () => {
      signIn.href = checkoutSignIn(editOrderId());
    };
    refreshSignIn();
    window.addEventListener("hashchange", refreshSignIn);
  }
  const caption = label?.textContent ?? "";
  const wait = (busy: boolean) => {
    if (!button || !label || !spinner) return;
    button.classList.toggle("busy", busy);
    button.setAttribute("aria-busy", String(busy));
    spinner.hidden = !busy;
    label.textContent = busy ? "Открываем оплату" : caption;
  };
  const fail = (message: string, field?: HTMLInputElement | null) => {
    if (error) {
      error.textContent = message;
      error.hidden = !message;
    }
    for (const input of [email, receipt, acceptance, consent, purchase]) {
      input?.classList.toggle("err", Boolean(message) && input === field);
      input?.setAttribute(
        "aria-invalid",
        String(Boolean(message) && input === field),
      );
    }
    if (message) field?.focus();
  };
  email?.addEventListener("input", () => fail(""));
  receipt?.addEventListener("input", () => {
    explainReceipt();
    fail("");
  });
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
    const r = await post(
      "attempts",
      {
        ...(form.elements.namedItem("lifetimePurchase")
          ? { lifetimePurchase: true }
          : {}),
        ...(purchase?.checked ? { purchaseAcceptance: purchase.value } : {}),
        ...confirmation,
        order,
        receiptContact: contact,
        connection: form.querySelector<HTMLInputElement | HTMLSelectElement>(
          '[name="method"]',
        )?.value,
      },
      order,
    );
    if (typeof r.url !== "string" || new URL(r.url).protocol !== "https:")
      throw new CheckoutError("Адрес банка недоступен.");
    if (id) sessionStorage.removeItem(key);
    location.assign(r.url);
  };
  signIn?.addEventListener("click", (event) => {
    if (!email?.value.trim()) return;
    event.preventDefault();
    form.requestSubmit();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (button?.classList.contains("busy")) return;
    const address = email?.value.trim() ?? "";
    if (signIn && !address) {
      location.assign(signIn.href);
      return;
    }
    if (email && !email.readOnly && !validEmail(address)) {
      fail("Проверь почту", email);
      return;
    }
    const contact = receiptContact.optional().safeParse(receipt?.value);
    if (!contact.success) {
      fail(
        "Укажи почту или номер телефона с кодом страны, начиная с +.",
        receipt,
      );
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
    // A guest may prefill the optional email sign-in form.
    if (signIn && email)
      try {
        sessionStorage.setItem("checkout-email", address);
      } catch {
        // Browser storage may be disabled.
      }
    if (signIn) {
      location.assign(signIn.href);
      return;
    }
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

// A payment in progress moves on by itself.
const check = document.querySelector<HTMLAnchorElement>("[data-payment-order]");
if (check) {
  const started = Date.now();
  const maxDuration = 120000;
  const slowAfter = 12000;
  let checking = false;
  const timer = window.setInterval(refresh, 3000);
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

  function refresh() {
    if (Date.now() - started >= maxDuration) {
      stop();
      if (check) check.hidden = false;
      return;
    }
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
        location.replace(link.href);
      } else view(Date.now() - started > slowAfter ? "slow" : "state");
    } catch {
      view("offline");
    } finally {
      checking = false;
    }
  }
}
