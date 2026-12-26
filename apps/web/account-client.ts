import { SignInBusy, withSignInLock } from "./sign-in-lock.js";
import { commerceDestination, learningDestination } from "./entry-route.js";
import {
  contactPaths,
  parseContactResponse,
  validEmail,
  type ContactResult,
} from "../../packages/contracts/contact-result.js";
import type {
  telegramBegin,
  telegramBeginResult,
  telegramProof,
  telegramStatusResult,
} from "../../packages/contracts/telegram.js";
import type { z } from "zod";

type TelegramBegin = z.infer<typeof telegramBegin>;
type TelegramBeginResult = z.infer<typeof telegramBeginResult>;
type TelegramStatus = z.infer<typeof telegramStatusResult>;
type TelegramAttempt = {
  purpose: TelegramBegin["purpose"];
  proof: z.infer<typeof telegramProof>;
  statusRequest?: AbortController;
  approved: boolean;
  cancelling: boolean;
  failures: number;
};

// The page carries either the sign-in steps or the signed-in account.
function find<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T | null;
}
function element<T extends HTMLElement = HTMLElement>(id: string) {
  return find<T>(id) as T;
}
function fallbackScreen() {
  return find("signed-in") ? "signed-in" : "email-step";
}
const codeLifetime = 5 * 60 * 1000;
const resendPause = 60;
let screen =
  document.querySelector<HTMLElement>(
    "[data-view]:not([hidden]), .statw:not([hidden])",
  )?.id ?? fallbackScreen();
let deliveryAddress = "";
let codeSentAt = 0;
let submitting = false;
let telegramAttempt: TelegramAttempt | undefined;
let occupiedLink: TelegramAttempt["proof"] | undefined;
let telegramPoll: number | undefined;
let lastTelegram: TelegramBegin | undefined;
let retry: (() => void) | undefined;

function toast(text: string) {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
}
function setError(name: string, message = "") {
  const error = find(name + "-error");
  if (error) {
    error.textContent = message;
    error.hidden = !message;
  }
  for (const id of name === "contact"
    ? ["contact-email", "contact-code"]
    : [name]) {
    const field = find(id);
    const invalid = Boolean(message) && !field?.closest("[hidden]");
    field?.classList.toggle("err", invalid);
    field?.setAttribute("aria-invalid", String(invalid));
  }
}
const errorOf = () =>
  ({
    "email-step": "email",
    "code-step": "code",
    "contact-step": "contact",
    "contact-wait": "contact-wait",
    "contact-review": "merge",
  })[screen];
function announce(message = "", error = false) {
  const name = errorOf();
  if (name) setError(name, error ? message : "");
  if (message && !(error && name)) toast(message);
}
function showConnectionError(again?: () => void) {
  retry = again;
  if (again && screen !== "signed-in") show("offline");
  else
    announce(
      "Не удалось связаться с сервером. Проверь подключение к интернету и попробуй ещё раз.",
      true,
    );
}
const connectionError = () => showConnectionError();

const order = [
  "email-step",
  "signed-in",
  "code-step",
  "contact-step",
  "contact-review",
];
// A reader without the site has no menu to come back to.
const alone = document.body.classList.contains("solo");
function show(next: string, focus = true) {
  const steps = document.querySelector<HTMLElement>("[data-steps]");
  const pageView = document.querySelector<HTMLElement>(".view");
  const bars = document.querySelectorAll<HTMLElement>("[data-bar]");
  const screens = document.querySelectorAll<HTMLElement>("[data-view],.statw");
  const previous = screen;
  screen = next;
  for (const part of screens) part.hidden = part.id !== next;
  const step = find(next)?.hasAttribute("data-view") ?? false;
  if (steps) steps.hidden = !step;
  const bar = find(next)?.dataset.view;
  for (const part of bars) part.hidden = part.dataset.bar !== bar;
  if (find("signed-in"))
    document.body.classList.toggle("solo", alone || next !== "signed-in");
  if (previous !== next && pageView) {
    const back =
      next === fallbackScreen() ||
      (order.includes(next) && order.indexOf(next) < order.indexOf(previous));
    pageView.classList.remove("enA", "fwd", "bwd");
    void pageView.offsetWidth;
    pageView.classList.add("enA", back ? "bwd" : "fwd");
    (document.body.classList.contains("solo") ? window : pageView).scrollTo(
      0,
      0,
    );
  }
  if (focus)
    (
      find(next)?.querySelector<HTMLElement>("input:not([hidden])") ??
      find(next)?.querySelector<HTMLElement>("h1")
    )?.focus({ preventScroll: true });
}
const reloaded = "account-notice";
function reloadWith(message: string) {
  try {
    sessionStorage.setItem(reloaded, message);
  } catch {
    // Browser storage may be disabled.
  }
  location.reload();
}
function showNotice() {
  try {
    const message = sessionStorage.getItem(reloaded);
    sessionStorage.removeItem(reloaded);
    if (message) toast(message);
  } catch {
    // Browser storage may be disabled.
  }
}
// The server chooses what a signed-in visitor sees next.
function enterCabinet() {
  const query = new URLSearchParams(location.search);
  const wanted = query.get("returnTo");
  if (query.has("returnTo"))
    location.replace(
      learningDestination(wanted) ?? commerceDestination(wanted) ?? "/",
    );
  else if (location.pathname === "/") location.replace("/");
  else location.reload();
}

type ContactKind = "email" | "telegram" | "unlink";
type ContactStep = ContactResult & { state: "current" | "next" | "review" };
type ContactFlow = {
  kind: ContactKind;
  current: "email" | "telegram";
  address: string;
  step?: ContactStep;
  fromLink?: TelegramAttempt["proof"];
};
const contactCopy = {
  email: { title: "Новая почта", success: "Почта изменена." },
  telegram: { title: "Другой Telegram", success: "Telegram заменён." },
  unlink: { title: "Отвязать Telegram", success: "Telegram отвязан." },
};
const contactErrors = {
  invalid_code: "Код не подошёл. Проверь письмо и попробуй ещё раз.",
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

function telegramDestination(botUrl: string) {
  const url = new URL(botUrl);
  const token = url.searchParams.get("start");
  if (token && /^[\w-]{1,64}$/.test(token) && !url.username && !url.password) {
    if (url.origin === "https://telegram.invalid") {
      return { command: `/start ${token}` };
    }
    if (url.origin === "https://t.me" && /^\/[\w]+$/.test(url.pathname)) {
      return {
        href: url.href,
        app: `tg://resolve?domain=${url.pathname.slice(1)}&start=${token}`,
      };
    }
  }
  return undefined;
}
function contactUsesTelegram(flow: ContactFlow, state: ContactStep["state"]) {
  return state === "current"
    ? flow.current === "telegram"
    : flow.kind === "telegram";
}
function showStandNote(id: string, command = "") {
  element(id).dataset.command = command;
  setHidden(id, !command);
}
function setHidden(id: string, hidden: boolean) {
  const target = find(id);
  if (target) target.hidden = hidden;
}
function showContactStatus(visible: boolean) {
  setHidden("contact-status", !visible);
  setHidden("contact-wait-status", !visible);
  setHidden("merge-status", !visible);
}

function renderReview(step: ContactStep) {
  const { preview, confirmation } = step;
  if (!preview || !confirmation) throw new Error("Missing merge review");
  element("merge-email").textContent = preview.email;
  element("merge-telegram").textContent = preview.telegramId;
  const counts = element("merge-counts");
  counts.replaceChildren();
  for (const [label, value] of [
    ["Покупок", preview.purchases],
    ["Платежей", preview.payments],
    ["Прав доступа", preview.rights],
    ["Пройдено уроков", preview.lessons],
    ["Закладок", preview.bookmarks],
    ["Автопродлений", preview.renewals],
  ] as const) {
    const line = document.createElement("div");
    line.className = "row";
    const count = document.createElement("b");
    count.textContent = String(value);
    const title = document.createElement("span");
    title.className = "rt";
    title.textContent = label;
    line.append(title, count);
    counts.append(line);
  }
  setError("merge");
  show("contact-review");
}
function renderContact(flow: ContactFlow) {
  const { kind, step } = flow;
  const viaBot = step !== undefined && contactUsesTelegram(flow, step.state);
  showContactStatus(false);
  setError("contact");
  setError("contact-wait");
  if (step?.state === "review") return renderReview(step);
  if (viaBot) {
    renderContactWait(step);
    return;
  }
  const showAddress = !step && kind === "email";
  setHidden("contact-address", !showAddress);
  setHidden("contact-code-field", !step);
  setHidden("contact-method-field", !showAddress);
  setHidden("replace-telegram", Boolean(step) || kind !== "unlink");
  const contactCode = find<HTMLInputElement>("contact-code");
  if (contactCode) contactCode.value = "";
  element("contact-title").textContent = step
    ? "Введи код"
    : kind === "email" && addingEmail()
      ? "Добавить почту"
      : kind === "telegram" && find("telegram-link")
        ? "Проверить оба кабинета"
        : contactCopy[kind].title;
  const detail = element("contact-detail");
  detail.textContent = step
    ? step.state === "current"
      ? (element("account-email").textContent ?? "")
      : flow.address
    : kind === "email"
      ? ""
      : kind === "telegram" && find("telegram-link")
        ? "Сначала запроси код на почту этого кабинета. Затем подтверди запрос в Telegram."
        : "Прежний Telegram потеряет доступ к кабинету и будет удалён из закрытых чатов, открытых через этот кабинет.";
  detail.hidden = !detail.textContent;
  element("contact-submit").textContent = step ? "Подтвердить" : "Продолжить";
  show("contact-step");
}
function renderContactWait(step: ContactStep) {
  const destination = step.botUrl
    ? telegramDestination(step.botUrl)
    : undefined;
  element("contact-wait-detail").textContent = !destination
    ? "Не удалось получить ссылку на бота. Отмени запрос и начни заново."
    : step.state === "next"
      ? "Открой бота из нового аккаунта Telegram"
      : "Открой бота из привязанного аккаунта Telegram";
  showStandNote("contact-controlled", destination?.command);
  const bot = element<HTMLAnchorElement>("contact-bot");
  bot.removeAttribute("href");
  bot.hidden = !destination?.href;
  if (destination?.href) bot.href = destination.href;
  setHidden("contact-approved", !destination);
  show("contact-wait");
}
function addingEmail() {
  return find("change-email")?.hasAttribute("data-add-email");
}
function openContact(kind: ContactKind, fromLink?: TelegramAttempt["proof"]) {
  if (submitting) return;
  contactFlow = {
    kind,
    current: "email",
    address: "",
    ...(fromLink ? { fromLink } : {}),
  };
  occupiedLink = undefined;
  const contactAddress = find<HTMLInputElement>("contact-email");
  const contactMethod = find<HTMLSelectElement>("contact-method");
  if (contactAddress) contactAddress.value = "";
  if (contactMethod) contactMethod.value = "email";
  renderContact(contactFlow);
}
function closeContact(message: string, error = false) {
  contactFlow = undefined;
  if (error) {
    show("signed-in");
    toast(message);
  } else reloadWith(message);
}
async function submitContact(action?: "cancel" | "status" | "merge") {
  const flow = contactFlow;
  if (submitting || !flow) return;
  const { kind, step } = flow;
  const contactAddress = find<HTMLInputElement>("contact-email");
  const contactCode = find<HTMLInputElement>("contact-code");
  const contactMethod = find<HTMLSelectElement>("contact-method");
  if (!step && action) {
    if (action === "cancel") {
      contactFlow = undefined;
      show("signed-in");
    }
    return;
  }
  if (!step) {
    flow.address = contactAddress?.value.trim() ?? "";
    if (kind === "email" && !validEmail(flow.address)) {
      setError("contact", emailProblem);
      contactAddress?.focus();
      return;
    }
    flow.current =
      kind === "email" && (addingEmail() || contactMethod?.value === "telegram")
        ? "telegram"
        : "email";
  }
  if (action === "merge" && step?.state !== "review") return;
  const body = step
    ? {
        id: step.id,
        ...(action === "merge"
          ? { confirmation: step.confirmation, agree: true }
          : {}),
        ...(!action && !contactUsesTelegram(flow, step.state)
          ? { code: contactCode?.value.trim() ?? "" }
          : {}),
      }
    : {
        kind,
        current: flow.current,
        ...(flow.fromLink ? { fromLink: flow.fromLink } : {}),
        ...(kind === "email" ? { email: flow.address } : {}),
      };
  lockActions(true);
  announce();
  try {
    const operation = action ?? step?.state;
    if (operation === "review") return;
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
      location.reload();
      return;
    }
    if (!parsed.ok) {
      const { error } = parsed.body;
      if (
        error === "expired" ||
        error === "cancelled" ||
        (step && error === "conflict")
      ) {
        closeContact(contactErrors[error], true);
      } else if (
        error === "pending" &&
        step &&
        !contactUsesTelegram(flow, step.state)
      ) {
        showContactStatus(true);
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
        closeContact(
          kind === "email" && addingEmail()
            ? "Почта добавлена."
            : contactCopy[kind].success,
        );
        break;
      case "cancelled":
      case "conflict":
        closeContact(contactErrors[result.state], true);
        break;
      case "merged":
        contactFlow = undefined;
        show("contact-merged");
        break;
      case "review":
      case "current":
      case "next":
        flow.step =
          step?.state === result.state && !result.botUrl && step.botUrl
            ? step
            : { ...result, state: result.state };
        renderContact(flow);
        if (action === "status") announce("Запрос ещё открыт.");
        break;
    }
  } catch {
    if (contactFlow !== flow) return;
    showContactStatus(Boolean(step));
    announce(
      step
        ? "Не удалось получить результат. Проверь состояние запроса."
        : "Не удалось начать запрос. Попробуй ещё раз.",
      true,
    );
  } finally {
    lockActions(false);
  }
}

const emailProblem = "Проверь адрес: в нём нет «@» или домена.";

// Only the pressed control fades; the rest keep their look while waiting.
function lockActions(locked: boolean) {
  submitting = locked;
  find("signed-in")?.setAttribute("aria-busy", String(locked));
  for (const field of document.querySelectorAll<
    HTMLButtonElement | HTMLInputElement
  >(
    "#entry-step button,#email-form button,#contact-form button,#contact-review button,#sign-out,[data-cancel-telegram]",
  ))
    field.disabled = locked;
  for (const field of document.querySelectorAll<HTMLInputElement>("input"))
    field.readOnly = locked;
}
function postAuth(
  operation: string,
  body: Record<string, string | undefined>,
  signal?: AbortSignal,
) {
  const send = async () => {
    // Don't leave a cookie-setting request running beyond the fallback lock.
    const controller =
      operation === "sign-in" ? new AbortController() : undefined;
    const timeout = controller
      ? window.setTimeout(() => controller.abort(), 25000)
      : undefined;
    const abort = controller?.signal ?? signal;
    try {
      return await fetch(`/api/v1/auth/${operation}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        ...(abort ? { signal: abort } : {}),
      });
    } finally {
      window.clearTimeout(timeout);
    }
  };
  if (operation === "sign-in") return withSignInLock(send);
  return send();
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
  rejected: string,
  success: () => void,
) {
  if (submitting) return;
  lockActions(true);
  announce();
  try {
    const response = await postAuth(operation, body);
    const result: unknown =
      response.status === 200 ? await response.json().catch(() => null) : null;
    if (
      hasSuccess(result) ||
      (operation === "sign-out" && response.status === 401)
    ) {
      success();
    } else if (operation === "sign-in" && response.status === 409) {
      show("telegram-conflict");
    } else if (response.status === 429) {
      show("limited");
    } else {
      announce(
        response.status === 200 || response.status >= 500
          ? "Сервис временно недоступен. Попробуй ещё раз."
          : rejected,
        true,
      );
    }
  } catch (reason) {
    if (reason instanceof SignInBusy) {
      show("telegram-conflict");
      return;
    }
    showConnectionError(
      operation === "sign-out"
        ? undefined
        : () => {
            show(
              operation === "sign-in" ? "code-step" : fallbackScreen(),
              false,
            );
            submit(operation, body, rejected, success).catch(connectionError);
          },
    );
  } finally {
    lockActions(false);
  }
}

function stopTelegramPoll(attempt: TelegramAttempt) {
  window.clearTimeout(telegramPoll);
  attempt.statusRequest?.abort();
  delete attempt.statusRequest;
}
function clearTelegramAttempt() {
  if (telegramAttempt) stopTelegramPoll(telegramAttempt);
  telegramAttempt = undefined;
  element("telegram-bot").removeAttribute("href");
  showStandNote("telegram-controlled");
}
function showTelegramPending(attempt: TelegramAttempt) {
  attempt.approved = false;
  const bot = element("telegram-bot");
  bot.hidden = !bot.hasAttribute("href");
  show("telegram-step");
}
function pendingTelegram() {
  const attempt = telegramAttempt;
  if (
    !attempt ||
    document.hidden ||
    attempt.cancelling ||
    attempt.approved ||
    submitting
  )
    return;
  return attempt;
}
async function checkTelegramStatus() {
  const attempt = pendingTelegram();
  if (!attempt || attempt.statusRequest) return;
  window.clearTimeout(telegramPoll);
  const request = new AbortController();
  attempt.statusRequest = request;
  const timeout = window.setTimeout(() => request.abort(), 8000);
  try {
    const response = await postAuth(
      "telegram/status",
      attempt.proof,
      request.signal,
    );
    if (
      response.status === 403 &&
      !request.signal.aborted &&
      attempt === telegramAttempt
    ) {
      clearTelegramAttempt();
      location.reload();
      return;
    }
    if (response.status !== 200) throw new Error("Telegram status unavailable");
    const status = (await response.json()) as TelegramStatus;
    window.clearTimeout(timeout);
    if (request.signal.aborted || attempt !== telegramAttempt) return;
    attempt.failures = 0;
    switch (status.state) {
      case "pending":
        if (screen === "offline") show("telegram-step");
        telegramPoll = window.setTimeout(() => {
          checkTelegramStatus().catch(connectionError);
        }, 2000);
        break;
      case "approved":
        attempt.approved = true;
        if (attempt.purpose === "link") await finishTelegram("complete");
        else
          await withSignInLock(
            () => finishTelegram("complete"),
            request.signal,
          );
        break;
      case "cancelled":
      case "expired":
      case "conflict":
        occupiedLink =
          status.state === "conflict" && attempt.purpose === "link"
            ? attempt.proof
            : undefined;
        clearTelegramAttempt();
        show(telegramProblem(status.state));
        break;
      case "consumed":
        clearTelegramAttempt();
        enterCabinet();
        break;
    }
  } catch (reason) {
    if (attempt.statusRequest !== request || attempt !== telegramAttempt)
      return;
    if (reason instanceof SignInBusy) {
      clearTelegramAttempt();
      show("telegram-conflict");
      return;
    }
    attempt.approved = false;
    if (document.hidden) return;
    if (++attempt.failures <= 2) {
      telegramPoll = window.setTimeout(() => {
        checkTelegramStatus().catch(connectionError);
      }, 1000 * attempt.failures);
      return;
    }
    showConnectionError(() => {
      checkTelegramStatus().catch(connectionError);
    });
  } finally {
    window.clearTimeout(timeout);
    if (attempt.statusRequest === request) delete attempt.statusRequest;
  }
}
// Reserve the tab during the click, before a slow begin request can lose user activation.
function openTelegramTab() {
  if (document.querySelector("[data-controlled-telegram]")) return null;
  let tab: Window | null = null;
  try {
    tab = window.open("about:blank", "_blank");
    if (!tab) return null;
    tab.opener = null;
    tab.document.title = "Открываем Telegram…";
    tab.document.body.textContent = "Открываем Telegram…";
    return tab;
  } catch {
    tab?.close();
    return null;
  }
}

async function beginTelegram(body: TelegramBegin) {
  if (submitting || telegramAttempt) return;
  // Arriving from another page is not a click, a new tab would be blocked.
  const gesture = navigator.userActivation?.isActive ?? true;
  const mobile = window.matchMedia("(pointer: coarse)").matches;
  let tab = gesture && !mobile ? openTelegramTab() : null;
  lastTelegram = body;
  const labels = Array.from(
    document.querySelectorAll("[data-login-label]"),
    (label) => ({ label, text: label.textContent }),
  );
  for (const { label } of labels) label.textContent = "Готовим ссылку…";
  lockActions(true);
  announce();
  try {
    const response = await postAuth(
      "telegram/begin",
      body,
      AbortSignal.timeout(10000),
    );
    if (response.status !== 200) {
      if (response.status === 429) show("limited");
      else if (response.status === 409 && body.purpose === "login")
        show("telegram-conflict");
      else
        announce(
          "Не удалось начать подтверждение через Telegram. Попробуй ещё раз.",
          true,
        );
      return;
    }
    const { attemptId, browserSecret, botUrl } =
      (await response.json()) as TelegramBeginResult;
    const destination = telegramDestination(botUrl);
    if (!destination) throw new Error("Invalid bot link");
    showStandNote("telegram-controlled", destination.command);
    if (destination.href)
      element<HTMLAnchorElement>("telegram-bot").href = destination.href;
    telegramAttempt = {
      purpose: body.purpose,
      proof: { attemptId, browserSecret },
      approved: false,
      cancelling: false,
      failures: 0,
    };
    showTelegramPending(telegramAttempt);
    if (destination.href && gesture) {
      try {
        // An external protocol leaves the waiting document and its proof in memory.
        if (mobile) location.assign(destination.app);
        else if (tab && !tab.closed) {
          tab.location.replace(destination.href);
          tab = null;
        }
      } catch {
        // Keep polling and let the user follow the same link manually.
      }
    }
  } catch {
    announce("Не удалось подготовить ссылку на бота. Попробуй ещё раз.", true);
  } finally {
    tab?.close();
    for (const { label, text } of labels) label.textContent = text;
    lockActions(false);
  }
  await checkTelegramStatus();
}
function telegramProblem(reason: unknown) {
  switch (reason) {
    case "expired":
      return "telegram-expired";
    case "cancelled":
      return "telegram-rejected";
    case "consumed":
    case "active_session":
    case "conflict":
      return "telegram-conflict";
  }
  throw new Error("Unexpected Telegram response");
}
async function finishTelegram(operation: "cancel" | "complete") {
  const attempt = telegramAttempt;
  if (
    !attempt ||
    submitting ||
    (operation === "complete" && (!attempt.approved || attempt.cancelling))
  )
    return;
  if (operation === "cancel") attempt.cancelling = true;
  stopTelegramPoll(attempt);
  lockActions(true);
  // Cover both headers and body while the sign-in lock is held.
  const request = new AbortController();
  const timeout = window.setTimeout(
    () => request.abort(),
    operation === "cancel" ? 10000 : 25000,
  );
  try {
    const response = await postAuth(
      `telegram/${operation}`,
      attempt.proof,
      request.signal,
    );
    if (attempt !== telegramAttempt) return;
    if (response.status === 403) {
      clearTelegramAttempt();
      location.reload();
      return;
    }
    if (response.status === 409) {
      const problem: unknown = await response.json();
      const failure = telegramProblem(
        problem && typeof problem === "object" && "error" in problem
          ? problem.error
          : undefined,
      );
      occupiedLink =
        failure === "telegram-conflict" && attempt.purpose === "link"
          ? attempt.proof
          : undefined;
      clearTelegramAttempt();
      show(failure);
      return;
    }
    if (response.status !== 200 || !hasSuccess(await response.json())) {
      throw new Error("Telegram request unavailable");
    }
    clearTelegramAttempt();
    if (operation === "cancel") {
      show(fallbackScreen());
      toast("Запрос отменён. Можно начать заново.");
    } else if (attempt.purpose === "link") reloadWith("Telegram подключён");
    else enterCabinet();
    return;
  } catch {
    if (attempt !== telegramAttempt) return;
    if (attempt.cancelling) {
      showConnectionError(() => {
        finishTelegram("cancel").catch(connectionError);
      });
      return;
    }
    showTelegramPending(attempt);
    showConnectionError(() => {
      checkTelegramStatus().catch(connectionError);
    });
    return;
  } finally {
    window.clearTimeout(timeout);
    lockActions(false);
  }
}

// A new code can be requested again once the minute is over.
let resendTimer = 0;
function countDown() {
  const button = find("resend");
  if (!button) return;
  window.clearInterval(resendTimer);
  const tick = () => {
    const left = Math.ceil(resendPause - (Date.now() - codeSentAt) / 1000);
    button.setAttribute("aria-disabled", String(left > 0));
    button.textContent =
      "Отправить ещё раз" +
      (left > 0
        ? ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
        : "");
    if (left <= 0) window.clearInterval(resendTimer);
  };
  resendTimer = window.setInterval(tick, 1000);
  tick();
}
function requestCode(address: string, resend: boolean) {
  submit(
    "request-code",
    { email: address },
    "Не удалось отправить код. Проверь адрес и попробуй ещё раз.",
    () => {
      deliveryAddress = address;
      codeSentAt = Date.now();
      element("recipient").textContent = address;
      element<HTMLInputElement>("code").value = "";
      setError("code");
      show("code-step");
      countDown();
      if (resend) toast("Новый код отправлен");
    },
  ).catch(connectionError);
}
function leave() {
  if (screen === "telegram-step")
    finishTelegram("cancel").catch(connectionError);
  else if (contactFlow) submitContact("cancel").catch(connectionError);
  else if (telegramAttempt) finishTelegram("cancel").catch(connectionError);
  else {
    show(fallbackScreen(), false);
    find("email")?.focus();
  }
}
const on = (target: string | Element | null, action: () => void) => {
  const button = typeof target === "string" ? find(target) : target;
  button?.addEventListener("click", action);
};
function onAll(selector: string, action: () => void) {
  for (const button of document.querySelectorAll(selector)) on(button, action);
}
function bindSharedButtons() {
  onAll("[data-leave]", leave);
  onAll("[data-reload]", () => location.reload());
  onAll("[data-cancel-telegram]", leave);
  onAll("[data-again]", () => {
    if (lastTelegram) beginTelegram(lastTelegram).catch(connectionError);
  });
  on("retry", () => {
    const again = retry;
    retry = undefined;
    if (again) again();
    else location.reload();
  });
}
function resumeTelegram() {
  const attempt = pendingTelegram();
  if (!attempt) return;
  // A pre-suspension request can hang or return an obsolete pending response.
  stopTelegramPoll(attempt);
  // Coalesce focus, visibility and pageshow from the same app switch.
  telegramPoll = window.setTimeout(() => {
    checkTelegramStatus().catch(connectionError);
  }, 50);
}
document.addEventListener("visibilitychange", resumeTelegram);
window.addEventListener("focus", resumeTelegram);
window.addEventListener("online", resumeTelegram);
window.addEventListener("pageshow", (event) => {
  if (telegramAttempt) resumeTelegram();
  else if (event.persisted && (find("signed-in") || find("email-step")))
    location.reload();
});

const email = find<HTMLInputElement>("email");
const code = find<HTMLInputElement>("code");
if (email && code) {
  try {
    email.value = sessionStorage.getItem("checkout-email") ?? "";
    sessionStorage.removeItem("checkout-email");
    if (email.value && screen === "entry-step") show("email-step", false);
  } catch {
    // Browser storage may be disabled.
  }
  email.addEventListener("input", () => setError("email"));
  find("email-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const address = email.value.trim();
    if (!validEmail(address)) {
      setError("email", emailProblem);
      email.focus();
    } else requestCode(address, false);
  });
  const signIn = () => {
    if (Date.now() - codeSentAt > codeLifetime) {
      show("code-expired");
      return;
    }
    submit(
      "sign-in",
      { email: deliveryAddress, code: code.value },
      "Код не подошёл. Проверь письмо или запроси новый.",
      enterCabinet,
    ).catch(connectionError);
  };
  let entered = 0;
  code.addEventListener("input", () => {
    code.value = code.value.replace(/\D/g, "").slice(0, 6);
    setError("code");
    window.clearTimeout(entered);
    if (code.value.length === 6) entered = window.setTimeout(signIn, 250);
  });
  find("code-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    window.clearTimeout(entered);
    if (code.value.length === 6) signIn();
    else setError("code", "В коде шесть цифр.");
  });
  on("resend", () => {
    if (find("resend")?.getAttribute("aria-disabled") !== "true")
      requestCode(deliveryAddress, true);
  });
  onAll("[data-resend]", () => requestCode(deliveryAddress, true));
  on("email-login", () => show("email-step"));
  onAll("[data-telegram-login]", () => {
    if (screen !== "entry-step") show(fallbackScreen(), false);
    beginTelegram({ purpose: "login" }).catch(connectionError);
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-telegram-login]",
  )) {
    const label = button.querySelector<HTMLElement>("[data-login-label]");
    if (label?.dataset.loginLabel) label.textContent = label.dataset.loginLabel;
    button.disabled = false;
  }
  on("edit-email", leave);
}
function bindProfile() {
  showNotice();
  on("change-email", () => openContact("email"));
  on("unlink-telegram", () => openContact("unlink"));
  on("replace-telegram", () => openContact("telegram"));
  on("merge-start", () => {
    if (occupiedLink) openContact("telegram", occupiedLink);
    else location.reload();
  });
  on("merge-confirm", () => {
    submitContact("merge").catch(connectionError);
  });
  on("telegram-link", () => {
    beginTelegram({ purpose: "link" }).catch(connectionError);
  });
  find("contact-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitContact().catch(connectionError);
  });
  for (const id of ["contact-status", "contact-wait-status", "merge-status"])
    on(id, () => {
      submitContact("status").catch(connectionError);
    });
  on("contact-approved", () => {
    submitContact().catch(connectionError);
  });
  on("sign-out", () => {
    submit("sign-out", {}, "Не удалось выйти. Попробуй ещё раз.", () =>
      location.replace(
        location.pathname === "/account" ? "/account" : location.pathname,
      ),
    ).catch(connectionError);
  });
  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-preference]",
  ))
    savePreference(button);
  if (location.hash === "#connect-telegram") {
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search,
    );
    if (find("telegram-link"))
      beginTelegram({ purpose: "link" }).catch(connectionError);
  }
}

function savePreference(button: HTMLElement) {
  const feedback = find(button.id.replace("-preference", "-feedback"));
  let saving = false;
  const render = (enabled: boolean) => {
    button.classList.toggle("on", enabled);
    button.setAttribute("aria-checked", String(enabled));
  };
  const save = async (wanted: boolean) => {
    saving = true;
    render(wanted);
    try {
      const reply = await fetch(
        "/api/v1/courses/" + button.dataset.preference,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: wanted }),
        },
      );
      const result: unknown = reply.ok ? await reply.json() : null;
      if (
        !result ||
        typeof result !== "object" ||
        !("enabled" in result) ||
        typeof result.enabled !== "boolean"
      )
        throw new Error();
      render(result.enabled);
      if (feedback) feedback.hidden = true;
    } catch {
      render(!wanted);
      if (feedback) {
        feedback.textContent = "Не удалось сохранить настройку. Повтори.";
        feedback.hidden = false;
      }
    } finally {
      saving = false;
    }
  };
  button.addEventListener("click", () => {
    if (!saving)
      save(button.getAttribute("aria-checked") !== "true").catch(
        connectionError,
      );
  });
}

// Credential flows keep their native document. The signed-in tabs can share
// the reader shell and receive fresh form controls with each server response.
let mountedProfile: HTMLElement | null = null;
function visit() {
  const profile = find("signed-in");
  if (profile === mountedProfile) return;
  mountedProfile = profile;
  contactFlow = undefined;
  retry = undefined;
  lastTelegram = undefined;
  if (!profile) return;
  screen = "signed-in";
  bindSharedButtons();
  bindProfile();
}
if (find("email-step")) bindSharedButtons();
visit();
document.addEventListener("cabinet:visit", visit);
