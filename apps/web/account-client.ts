function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const screens = {
  loading: element("loading"),
  unavailable: element("unavailable"),
  denied: element("denied"),
  email: element("email-step"),
  code: element("code-step"),
  account: element("signed-in"),
};
const email = element<HTMLInputElement>("email");
const code = element<HTMLInputElement>("code");
const recipient = element("recipient");
const accountEmail = element("account-email");
const accountRole = element("account-role");
const feedback = element("feedback");
const authorPage = window.location.pathname === "/author";
let deliveryAddress = "";
let submitting = false;

function announce(message = "", error = false) {
  feedback.toggleAttribute("data-error", error);
  feedback.textContent = message;
}

function showConnectionError() {
  announce(
    "Не удалось связаться с сервером. Проверь подключение к интернету и попробуй ещё раз.",
    true,
  );
}

function show(screen: keyof typeof screens, focus = true) {
  for (const section of Object.values(screens)) {
    section.hidden = section !== screens[screen];
  }
  if (focus) screens[screen].querySelector("h2")?.focus();
}

function showEmailForm(focus = true) {
  deliveryAddress = "";
  recipient.textContent = "";
  code.value = "";
  accountEmail.textContent = "";
  accountRole.textContent = "";
  element("author-link").hidden = true;
  show("email", focus);
}

function showDenied(signedOut: boolean, focus: boolean) {
  element("denied-title").textContent = signedOut
    ? "Войди в кабинет"
    : "Доступ закрыт";
  element("denied-detail").textContent = signedOut
    ? "Войди по почте, чтобы открыть раздел автора."
    : authorPage
      ? "Этот раздел доступен автору."
      : "Для этой сессии кабинет недоступен.";
  show("denied", focus);
}

async function loadPage(focus = true) {
  announce();
  show("loading", false);
  try {
    const response = await fetch(
      authorPage ? "/api/v1/author" : "/api/v1/account",
    );
    if (response.status === 401 && !authorPage) {
      showEmailForm(focus);
      return;
    }
    if (response.status === 401 || response.status === 403) {
      showDenied(response.status === 401, focus);
      return;
    }
    if (response.status !== 200) throw new Error("Account unavailable");
    const account: unknown = await response.json();
    if (
      !account ||
      typeof account !== "object" ||
      !("accountId" in account) ||
      typeof account.accountId !== "string" ||
      !("email" in account) ||
      typeof account.email !== "string" ||
      !("role" in account) ||
      (account.role !== "author" && account.role !== "buyer")
    ) {
      throw new Error("Invalid account response");
    }
    if (authorPage && account.role !== "author") {
      showDenied(false, focus);
      return;
    }
    accountEmail.textContent = account.email;
    accountRole.textContent =
      account.role === "author" ? "Автор" : "Покупатель";
    element("author-link").hidden = authorPage || account.role !== "author";
    show("account", focus);
  } catch {
    show("unavailable", focus);
  }
}

function lockActions(locked: boolean) {
  for (const button of document.querySelectorAll("button")) {
    button.disabled = locked;
  }
  email.readOnly = locked;
  code.readOnly = locked;
}

async function submit(
  operation: "request-code" | "sign-in" | "sign-out",
  body: Record<string, string>,
  pending: string,
  rejected: string,
  success: () => void | Promise<void>,
) {
  if (submitting) return;
  submitting = true;
  lockActions(true);
  announce(pending);
  try {
    const response = await fetch(`/api/v1/auth/${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (
      response.status === 200 ||
      (operation === "sign-out" && response.status === 401)
    ) {
      announce();
      await success();
    } else {
      const message =
        response.status === 429
          ? "Слишком много попыток. Попробуй чуть позже."
          : response.status >= 500
            ? "Сервис временно недоступен. Попробуй ещё раз."
            : rejected;
      announce(message, true);
    }
  } catch {
    showConnectionError();
  } finally {
    lockActions(false);
    submitting = false;
  }
}

function requestCode(address: string, resend: boolean) {
  submit(
    "request-code",
    { email: address },
    "Отправляем код…",
    "Не удалось отправить код. Проверь адрес и попробуй ещё раз.",
    () => {
      deliveryAddress = address;
      recipient.textContent = address;
      code.value = "";
      show("code", !resend);
      if (resend) announce("Отправили новый код.");
    },
  ).catch(showConnectionError);
}

element("email-form").addEventListener("submit", (event) => {
  event.preventDefault();
  requestCode(email.value.trim(), false);
});

element("code-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submit(
    "sign-in",
    { email: deliveryAddress, code: code.value.trim() },
    "Проверяем код…",
    "Код неверный или больше не действует. Проверь его или запроси новый.",
    () => loadPage(),
  ).catch(showConnectionError);
});

element("resend").addEventListener("click", () =>
  requestCode(deliveryAddress, true),
);
element("edit-email").addEventListener("click", () => {
  announce();
  showEmailForm(false);
  email.focus();
});

element("sign-out").addEventListener("click", () => {
  submit(
    "sign-out",
    {},
    "Выходим…",
    "Не удалось выйти. Попробуй ещё раз.",
    () => {
      email.value = "";
      showEmailForm(!authorPage);
      if (authorPage) showDenied(true, true);
    },
  ).catch(showConnectionError);
});
element("retry").addEventListener("click", () => {
  loadPage().catch(showConnectionError);
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) loadPage(false).catch(showConnectionError);
});
await loadPage(false);

export {};
