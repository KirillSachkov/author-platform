import { commerceDestination, learningDestination } from "./entry-route.js";
import {
  contactPaths,
  parseContactResponse,
  type ContactResult,
} from "../../packages/contracts/contact-result.js";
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
  contact: element("contact-step"),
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
  if (focus)
    screens[screen]
      .querySelector<HTMLElement>("h2:not([hidden]),input")
      ?.focus();
}

type ContactKind = "email" | "telegram" | "unlink";
type ContactStep = ContactResult & { state: "current" | "next" };
type ContactFlow = {
  kind: ContactKind;
  current: "email" | "telegram";
  step?: ContactStep;
};
const contactCopy = {
  email: { title: "Смена почты", success: "Почта изменена." },
  telegram: { title: "Замена Telegram", success: "Telegram заменён." },
  unlink: { title: "Отвязка Telegram", success: "Telegram отвязан." },
};
const contactErrors = {
  invalid_code: "Неверный код. Проверь письмо и попробуй ещё раз.",
  delivery_failed: "Не удалось отправить письмо. Попробуй ещё раз.",
  rate_limited: "Слишком много попыток. Попробуй чуть позже.",
  pending:
    "Подтверждение в Telegram пока не получено. Подтверди запрос в боте и попробуй ещё раз.",
  expired: "Срок запроса истёк. Начни заново.",
  cancelled: "Запрос отменён. Можно начать заново.",
  conflict:
    "Не удалось изменить контакт. Проверь данные. Если контакт уже связан с другим кабинетом, обратись в поддержку.",
  invalid_request: "Проверь данные и попробуй ещё раз.",
};

function isContactError(error: string): error is keyof typeof contactErrors {
  return Object.hasOwn(contactErrors, error);
}

let contactFlow: ContactFlow | undefined;
const contactAddress = element<HTMLInputElement>("contact-email");
const contactCode = element<HTMLInputElement>("contact-code");
const contactBot = element<HTMLAnchorElement>("contact-bot");
const contactMethod = element<HTMLSelectElement>("contact-method");
const contactMethodField = element("contact-method-field");
const contactStatus = element("contact-status");

function telegramDestination(botUrl: string) {
  const url = new URL(botUrl);
  const token = url.searchParams.get("start");
  if (token && /^[\w-]{1,64}$/.test(token) && !url.username && !url.password) {
    if (url.origin === "https://telegram.invalid") {
      return { command: `/start ${token}` };
    }
    if (url.origin === "https://t.me" && /^\/[\w]+$/.test(url.pathname)) {
      return { href: url.href };
    }
  }
  return undefined;
}

function contactUsesTelegram(flow: ContactFlow, state: ContactStep["state"]) {
  return state === "current"
    ? flow.current === "telegram"
    : flow.kind === "telegram";
}

function updateContactMethod() {
  contactMethodField.hidden =
    contactFlow?.kind !== "email" ||
    contactFlow.step !== undefined ||
    !element("account-telegram-id").textContent;
  contactMethod.disabled = contactMethodField.hidden || submitting;
}

function renderContact(flow: ContactFlow) {
  const { kind, step } = flow;
  const viaBot = step !== undefined && contactUsesTelegram(flow, step.state);
  const destination =
    viaBot && step.botUrl && step.confirmationCode
      ? telegramDestination(step.botUrl)
      : undefined;
  const showAddress = !step && kind === "email";
  const showCode = step !== undefined && !viaBot;
  contactAddress.disabled = !showAddress;
  contactCode.disabled = !showCode;
  contactCode.value = "";
  element("contact-address").hidden = !showAddress;
  element("contact-code-field").hidden = !showCode;
  element("contact-title").textContent = contactCopy[kind].title;
  updateContactMethod();
  contactStatus.hidden = true;

  const detail = element("contact-detail");
  if (!step) {
    detail.textContent =
      kind === "email"
        ? ""
        : "Прежний Telegram потеряет доступ к кабинету и будет удалён из закрытых чатов, открытых через этот кабинет.";
  } else if (showCode) {
    const recipient =
      step.state === "current"
        ? accountEmail.textContent
        : contactAddress.value.trim();
    detail.textContent = `Код отправлен на ${recipient}.`;
  } else if (destination && step.state === "next") {
    detail.textContent = "Открой бота из нового аккаунта Telegram.";
  } else if (!destination) {
    detail.textContent =
      "Не удалось получить ссылку на бота. Отмени запрос и начни заново.";
  } else {
    detail.textContent = "Открой бота из привязанного аккаунта Telegram.";
  }
  detail.hidden = !detail.textContent;

  element("contact-number").hidden = !destination;
  element("contact-confirmation").textContent = destination
    ? (step?.confirmationCode ?? "")
    : "";
  element("contact-command").textContent = destination?.command ?? "";
  element("contact-controlled").hidden = !destination?.command;
  contactBot.removeAttribute("href");
  contactBot.hidden = !destination?.href;
  if (destination?.href) contactBot.href = destination.href;

  const submit = element("contact-submit");
  submit.hidden = viaBot && !destination;
  submit.textContent = viaBot
    ? "Я подтвердил в Telegram"
    : step
      ? "Подтвердить"
      : "Продолжить";
  show("contact");
}

function openContact(kind: ContactKind) {
  if (submitting) return;
  contactFlow = { kind, current: "email" };
  contactAddress.value = "";
  contactMethod.value = "email";
  announce();
  renderContact(contactFlow);
}

async function closeContact(message: string, error = false) {
  contactFlow = undefined;
  contactCode.value = "";
  contactAddress.value = "";
  contactBot.removeAttribute("href");
  element("contact-command").textContent = "";
  element("contact-confirmation").textContent = "";
  await loadPage();
  announce(message, error);
}

async function submitContact(action?: "cancel" | "status") {
  const flow = contactFlow;
  if (submitting || !flow) return;
  const { kind, step } = flow;
  if (!step && action) {
    if (action === "cancel") {
      contactFlow = undefined;
      contactAddress.value = "";
      show("account");
      announce();
    }
    return;
  }

  if (!step) {
    flow.current =
      !contactMethod.disabled && contactMethod.value === "telegram"
        ? "telegram"
        : "email";
  }
  const body = step
    ? {
        id: step.id,
        ...(!action && !contactUsesTelegram(flow, step.state)
          ? { code: contactCode.value.trim() }
          : {}),
      }
    : {
        kind,
        current: flow.current,
        ...(kind === "email" ? { email: contactAddress.value.trim() } : {}),
      };
  submitting = true;
  lockActions(true);
  contactMethod.disabled = true;
  contactAddress.readOnly = contactCode.readOnly = true;
  announce(action === "cancel" ? "Отменяем запрос…" : "Проверяем запрос…");
  try {
    const operation = action ?? step?.state;
    const path = operation ? contactPaths[operation] : contactPaths.begin;
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = parseContactResponse(
      path,
      response.status,
      await response.json(),
    );
    if (contactFlow !== flow) return;
    if (response.status === 401) {
      await closeContact("Войди снова, чтобы изменить контакты.", true);
      return;
    }
    if (!parsed.ok) {
      const { error } = parsed.body;
      if (
        error === "expired" ||
        error === "cancelled" ||
        (step && error === "conflict")
      ) {
        await closeContact(contactErrors[error], error !== "cancelled");
      } else if (
        error === "pending" &&
        step &&
        !contactUsesTelegram(flow, step.state)
      ) {
        contactStatus.hidden = false;
        announce("Шаг ещё не подтверждён. Проверь состояние запроса.", true);
      } else if (isContactError(error)) {
        announce(contactErrors[error], true);
      } else {
        throw new Error("Contact request failed");
      }
      return;
    }
    const result = parsed.body;
    if (step && result.id !== step.id)
      throw new Error("Unexpected contact request");
    switch (result.state) {
      case "done":
        await closeContact(contactCopy[kind].success);
        break;
      case "cancelled":
      case "conflict":
        await closeContact(
          contactErrors[result.state],
          result.state === "conflict",
        );
        break;
      case "current":
      case "next":
        flow.step =
          step?.state === result.state && !result.botUrl && step.botUrl
            ? step
            : { ...result, state: result.state };
        renderContact(flow);
        announce(action === "status" ? "Запрос ещё открыт." : "");
        break;
    }
  } catch {
    if (contactFlow !== flow) return;
    contactStatus.hidden = !step;
    announce(
      step
        ? "Не удалось получить результат. Проверь состояние запроса."
        : "Не удалось начать запрос. Попробуй ещё раз.",
      true,
    );
  } finally {
    contactAddress.readOnly = contactCode.readOnly = false;
    lockActions(false);
    submitting = false;
    updateContactMethod();
  }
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
  element("replace-telegram").hidden = true;
  element("unlink-telegram").hidden = true;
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
    if (telegramId === null && location.hash === "#connect-telegram") {
      history.replaceState(null, "", location.pathname);
      await beginTelegram({ purpose: "link" });
    }
    element("replace-telegram").hidden = telegramId === null;
    element("unlink-telegram").hidden = telegramId === null;
    updateContactMethod();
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
    const query = new URLSearchParams(location.search);
    if (!authorPage && query.has("returnTo")) {
      const returnTo = query.get("returnTo");
      const destination =
        learningDestination(returnTo) ?? commerceDestination(returnTo);
      location.replace(destination ?? "/");
      return;
    }
    const returnTo = sessionStorage.getItem("commerce-return");
    const checkout = commerceDestination(returnTo);
    if (!authorPage && checkout) {
      sessionStorage.removeItem("commerce-return");
      location.replace(checkout);
      return;
    }
    if (location.pathname === "/") {
      location.replace("/");
      return;
    }
    accountEmail.textContent = account.email;
    accountRole.textContent =
      account.role === "author" ? "Автор" : "Покупатель";
    element("author-link").hidden = authorPage || account.role !== "author";
    show("account", focus);
    if (!authorPage) loadNewsPreference().catch(showConnectionError);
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
    const destination = telegramDestination(botUrl);
    if (!destination) throw new Error("Invalid bot link");
    if (destination.command) telegramCommand.textContent = destination.command;
    if (destination.href) telegramBot.href = destination.href;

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
element("change-email").addEventListener("click", () => openContact("email"));
element("replace-telegram").addEventListener("click", () =>
  openContact("telegram"),
);
element("unlink-telegram").addEventListener("click", () =>
  openContact("unlink"),
);
element("contact-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submitContact().catch(showConnectionError);
});
element("contact-cancel").addEventListener("click", () => {
  submitContact("cancel").catch(showConnectionError);
});
contactStatus.addEventListener("click", () => {
  submitContact("status").catch(showConnectionError);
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
    contactFlow = undefined;
    clearTelegramAttempt();
    loadPage(false).catch(showConnectionError);
  }
});
await loadPage(false);

async function loadNewsPreference() {
  await Promise.all(["news", "announcements", "reminders"].map(loadPreference));
}
async function loadPreference(category: string) {
  const checkbox = document.querySelector<HTMLInputElement>(
    "#" + category + "-preference",
  );
  const feedback = document.getElementById(category + "-feedback");
  if (!checkbox || !feedback) return;
  const sync = async (save: boolean) => {
    checkbox.disabled = true;
    try {
      const r = await fetch(
        category === "news"
          ? "/api/v1/courses/news-preference"
          : "/api/v1/courses/live/preferences/" + category,
        save
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ enabled: checkbox.checked }),
            }
          : {},
      );
      if (!r.ok) throw new Error();
      const result: unknown = await r.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("enabled" in result) ||
        typeof result.enabled !== "boolean"
      )
        throw new Error();
      checkbox.checked = result.enabled;
      feedback.textContent = save ? "Настройка сохранена." : "";
      checkbox.disabled = false;
    } catch {
      feedback.textContent = "Не удалось проверить настройку. Обнови страницу.";
    }
  };
  checkbox.onchange = () => sync(true).catch(showConnectionError);
  await sync(false);
}
