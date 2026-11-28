import type { AccountView } from "../../packages/contracts/identity.js";
import type {
  telegramBegin,
  telegramBeginResult,
  telegramLinkResult,
  telegramProof,
  telegramStatusResult,
} from "../../packages/contracts/telegram.js";
import type { z } from "zod";

type TelegramBegin = z.infer<typeof telegramBegin>;
type TelegramBeginResult = z.infer<typeof telegramBeginResult>;
type TelegramLink = z.infer<typeof telegramLinkResult>;
type TelegramStatus = z.infer<typeof telegramStatusResult>;
type TelegramAttempt = {
  purpose: TelegramBegin["purpose"];
  proof: z.infer<typeof telegramProof>;
  statusRequest?: AbortController;
  approved: boolean;
};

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
  telegram: element("telegram-step"),
};
const email = element<HTMLInputElement>("email");
const code = element<HTMLInputElement>("code");
const recipient = element("recipient");
const accountEmail = element("account-email");
const accountRole = element("account-role");
const feedback = element("feedback");
const telegramBot = element<HTMLAnchorElement>("telegram-bot");
const telegramCheck = element<HTMLButtonElement>("telegram-check");
const telegramComplete = element<HTMLButtonElement>("telegram-complete");
const telegramControlled = element("telegram-controlled");
const telegramCommand = element("telegram-command");
const authorPage = window.location.pathname === "/author";
let deliveryAddress = "";
let submitting = false;
let telegramAttempt: TelegramAttempt | undefined;
let telegramPoll: number | undefined;
let telegramLinkRequest: AbortController | undefined;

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
  resetTelegramLink();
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

function resetTelegramLink() {
  telegramLinkRequest?.abort();
  telegramLinkRequest = undefined;
  element("account-telegram").hidden = true;
  element("account-telegram-id").textContent = "";
  element("telegram-link").hidden = true;
  element("telegram-link-error").hidden = true;
  element("telegram-link-retry").hidden = true;
}

async function loadTelegramLink() {
  resetTelegramLink();
  const request = new AbortController();
  telegramLinkRequest = request;
  try {
    const response = await fetch("/api/v1/auth/telegram/link", {
      signal: request.signal,
    });
    if (response.status !== 200)
      throw new Error("Telegram linkage unavailable");
    const { telegramId } = (await response.json()) as TelegramLink;
    if (request.signal.aborted) return;
    element("account-telegram").hidden = telegramId === null;
    element("account-telegram-id").textContent = telegramId ?? "";
    element("telegram-link").hidden = telegramId !== null;
  } catch {
    if (request.signal.aborted) return;
    element("telegram-link-error").hidden = false;
    element("telegram-link-retry").hidden = false;
  } finally {
    if (telegramLinkRequest === request) telegramLinkRequest = undefined;
  }
}

async function loadPage(focus = true) {
  resetTelegramLink();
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
    const account = (await response.json()) as AccountView;
    if (authorPage && account.role !== "author") {
      showDenied(false, focus);
      return;
    }
    accountEmail.textContent = account.email;
    accountRole.textContent =
      account.role === "author" ? "Автор" : "Покупатель";
    element("author-link").hidden = authorPage || account.role !== "author";
    show("account", focus);
    if (!authorPage) loadTelegramLink().catch(showConnectionError);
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

function postAuth(
  operation: string,
  body: Record<string, string>,
  signal?: AbortSignal,
) {
  return fetch(`/api/v1/auth/${operation}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

function hasSuccess(result: unknown) {
  return (
    result !== null &&
    typeof result === "object" &&
    "ok" in result &&
    result.ok === true &&
    Object.keys(result).length === 1
  );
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
    const response = await postAuth(operation, body);
    const result: unknown =
      response.status === 200 ? await response.json().catch(() => null) : null;
    if (
      hasSuccess(result) ||
      (operation === "sign-out" && response.status === 401)
    ) {
      announce();
      await success();
    } else {
      const message =
        response.status === 429
          ? "Слишком много попыток. Попробуй чуть позже."
          : response.status === 200 || response.status >= 500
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

function clearTelegramAttempt() {
  window.clearTimeout(telegramPoll);
  telegramAttempt?.statusRequest?.abort();
  telegramAttempt = undefined;
  telegramBot.removeAttribute("href");
  telegramCommand.textContent = "";
  element("telegram-attempt").textContent = "";
  element("telegram-id").textContent = "";
}

function showTelegramPending(attempt: TelegramAttempt) {
  attempt.approved = false;
  element("telegram-id").textContent = "";
  element("telegram-approved").hidden = true;
  element("telegram-wait").hidden = false;
  telegramBot.hidden = !telegramBot.hasAttribute("href");
  telegramControlled.hidden = !telegramCommand.textContent;
  telegramCheck.hidden = false;
  telegramComplete.hidden = true;
}

function showTelegramApproval(attempt: TelegramAttempt, telegramId: string) {
  attempt.approved = true;
  element("telegram-id").textContent = telegramId;
  element("telegram-approved").hidden = false;
  element("telegram-wait").hidden = true;
  telegramBot.hidden = true;
  telegramControlled.hidden = true;
  telegramCheck.hidden = true;
  telegramComplete.hidden = false;
  element("telegram-approved").focus();
}

function returnFromTelegram(attempt: TelegramAttempt, message: string) {
  clearTelegramAttempt();
  show(attempt.purpose === "link" ? "account" : "email");
  announce(message);
}

async function checkTelegramStatus() {
  const attempt = telegramAttempt;
  if (!attempt || attempt.approved || attempt.statusRequest || submitting)
    return;
  window.clearTimeout(telegramPoll);
  const request = new AbortController();
  attempt.statusRequest = request;
  try {
    const response = await postAuth(
      "telegram/status",
      attempt.proof,
      request.signal,
    );
    if (response.status !== 200) throw new Error("Telegram status unavailable");
    const status = (await response.json()) as TelegramStatus;
    if (request.signal.aborted || attempt !== telegramAttempt) return;

    switch (status.state) {
      case "pending":
        announce();
        telegramPoll = window.setTimeout(() => {
          checkTelegramStatus().catch(showConnectionError);
        }, 2000);
        break;
      case "approved":
        announce();
        showTelegramApproval(attempt, status.telegramId);
        break;
      case "cancelled":
        returnFromTelegram(attempt, "Запрос отменён. Можно начать заново.");
        break;
      case "expired":
        returnFromTelegram(attempt, "Срок запроса истёк. Начни заново.");
        break;
      case "conflict":
        returnFromTelegram(
          attempt,
          attempt.purpose === "link"
            ? "Не удалось привязать этот Telegram. Обратись в поддержку."
            : "Этот Telegram не связан с указанной почтой. Попробуй войти по почте.",
        );
        break;
      case "consumed":
        clearTelegramAttempt();
        await loadPage();
        announce("Запрос уже использован. При необходимости начни заново.");
        break;
    }
  } catch {
    if (!request.signal.aborted && attempt === telegramAttempt) {
      announce("Не удалось проверить запрос. Попробуй ещё раз.", true);
    }
  } finally {
    if (attempt.statusRequest === request) delete attempt.statusRequest;
  }
}

async function beginTelegram(body: TelegramBegin) {
  if (submitting || telegramAttempt) return;
  submitting = true;
  lockActions(true);
  announce("Готовим запрос для Telegram…");
  try {
    const response = await postAuth("telegram/begin", body);
    if (response.status !== 200) {
      announce(
        response.status === 429
          ? "Слишком много попыток. Попробуй чуть позже."
          : "Не удалось начать подтверждение через Telegram. Попробуй ещё раз.",
        true,
      );
      return;
    }
    const { attemptId, browserSecret, botUrl, confirmationCode } =
      (await response.json()) as TelegramBeginResult;
    const url = new URL(botUrl);
    const token = url.searchParams.get("start");
    if (
      !token ||
      !/^[\w-]{1,64}$/.test(token) ||
      url.username ||
      url.password
    ) {
      throw new Error("Invalid bot link");
    }
    if (url.origin === "https://telegram.invalid") {
      telegramCommand.textContent = `/start ${token}`;
    } else if (
      url.origin === "https://t.me" &&
      /^\/[\w]+$/.test(url.pathname)
    ) {
      telegramBot.href = url.href;
    } else {
      throw new Error("Invalid bot link");
    }

    telegramAttempt = {
      purpose: body.purpose,
      proof: { attemptId, browserSecret },
      approved: false,
    };
    element("telegram-attempt").textContent = confirmationCode;
    element("telegram-title").textContent =
      body.purpose === "link" ? "Подключение Telegram" : "Вход через Telegram";
    telegramComplete.textContent =
      body.purpose === "link" ? "Подтвердить привязку" : "Подтвердить вход";
    showTelegramPending(telegramAttempt);
    announce();
    show("telegram");
  } catch {
    announce("Не удалось подготовить ссылку на бота. Попробуй ещё раз.", true);
  } finally {
    lockActions(false);
    submitting = false;
  }
  await checkTelegramStatus();
}

async function finishTelegram(operation: "cancel" | "complete") {
  const attempt = telegramAttempt;
  if (!attempt || submitting || (operation === "complete" && !attempt.approved))
    return;
  window.clearTimeout(telegramPoll);
  attempt.statusRequest?.abort();
  delete attempt.statusRequest;
  submitting = true;
  lockActions(true);
  announce(
    operation === "cancel" ? "Отменяем запрос…" : "Подтверждаем запрос…",
  );
  try {
    const response = await postAuth(`telegram/${operation}`, attempt.proof);
    if (attempt !== telegramAttempt) return;
    if (response.status !== 200 || !hasSuccess(await response.json())) {
      throw new Error("Telegram request unavailable");
    }
    if (operation === "cancel") {
      returnFromTelegram(attempt, "Запрос отменён. Можно начать заново.");
    } else {
      clearTelegramAttempt();
      await loadPage();
    }
    return;
  } catch {
    if (attempt !== telegramAttempt) return;
    showTelegramPending(attempt);
    announce(
      "Не удалось завершить действие. Проверяем состояние запроса.",
      true,
    );
  } finally {
    lockActions(false);
    submitting = false;
  }
  await checkTelegramStatus();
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
  const address = email.value.trim();
  if (event.submitter === element("telegram-login")) {
    beginTelegram({ purpose: "login", email: address }).catch(
      showConnectionError,
    );
  } else {
    requestCode(address, false);
  }
});

element("telegram-link").addEventListener("click", () => {
  beginTelegram({ purpose: "link" }).catch(showConnectionError);
});
element("telegram-link-retry").addEventListener("click", () => {
  loadTelegramLink().catch(showConnectionError);
});
telegramCheck.addEventListener("click", () => {
  checkTelegramStatus().catch(showConnectionError);
});
telegramComplete.addEventListener("click", () => {
  finishTelegram("complete").catch(showConnectionError);
});
element("telegram-cancel").addEventListener("click", () => {
  finishTelegram("cancel").catch(showConnectionError);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    checkTelegramStatus().catch(showConnectionError);
  }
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
  if (event.persisted) {
    clearTelegramAttempt();
    loadPage(false).catch(showConnectionError);
  }
});
await loadPage(false);
