import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  studentAccountId,
  student,
  supportDetail,
  type SupportDetail,
} from "../../packages/contracts/support.js";
import { sendSupportCommand } from "./support-api.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { studentPanel, noticeSettings } from "./student-panel.js";
import { escapeHtml } from "./html.js";

export const supportRoute = "/author/support";

function layout(title: string, content: string, script = "") {
  return `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Авторская платформа</title>
<style>
  :root { color-scheme: light; font: 16px/1.5 system-ui, sans-serif; color: #202c28; background: #f7f8f4 }
  * { box-sizing: border-box }
  body { margin: 0 }
  main { max-width: 52rem; margin: auto; padding: 1rem clamp(1rem,4vw,2rem) 3rem; overflow-wrap: anywhere }
  h1 { font: normal clamp(2rem,7vw,3rem)/1.1 Georgia,serif; margin-block: .75rem 1.25rem }
  h2 { font-size: 1.2rem; margin-block: 0 .65rem }
  h3 { font-size: 1rem; margin-block: 0 .45rem }
  summary { min-height: 44px; cursor: pointer; align-content: center; color: #23583f }
  a { color: #23583f; text-underline-offset: .2em }
  nav a, button, input, select { min-height: 44px }
  nav a { display: inline-flex; align-items: center }
  nav { display: flex; gap: 1rem; flex-wrap: wrap }
  .panel { background: #fff; border: 1px solid #d9dfd5; border-radius: .8rem; padding: clamp(1rem,4vw,1.5rem); margin-block: 1rem }
  .panel > :last-child { margin-bottom: 0 }
  form { display: grid; gap: .75rem }
  label { display: grid; gap: .25rem; font-weight: 550 }
  .checkbox { display: flex; align-items: center; gap: .65rem; font-weight: normal }
  .checkbox input { width: 1.2rem }
  input:not([type="checkbox"]), select { width: 100%; min-width: 0; max-width: 100%; border: 1px solid #748379; border-radius: .45rem; padding: .5rem; color: inherit; background: #fff }
  input, button, select { font: inherit }
  button { background: #23583f; border: 1px solid #23583f; color: #fff; border-radius: .45rem; padding: .45rem .8rem; cursor: pointer }
  button:disabled { opacity: .65; cursor: wait }
  button.secondary { background: #fff; color: #23583f }
  :focus-visible { outline: 3px solid #286747; outline-offset: 3px }
  ul { padding-left: 1.3rem }
  li + li { margin-top: .5rem }
  dl { margin-block: .5rem 0 }
  dt { color: #4c5d53 }
  dd { margin: 0 0 .5rem }
  .order-link { font-weight: 650; min-height: 44px; display: inline-flex; align-items: center }
  .metadata { color: #4c5d53; margin-block: 0 .25rem }
  .records { padding: 0; list-style: none; margin-bottom: 0 }
  .records > li + li { border-top: 1px solid #d9dfd5; padding-top: .75rem; margin-top: .75rem }
  [data-error] { color: #943028 }
  [hidden] { display: none !important }
  @media (min-width: 45rem) {
    .search { grid-template-columns: minmax(0,1fr) auto auto; align-items: end }
  }
</style>${script}</head><body><main>${content}</main></body></html>`;
}

function send(
  res: ServerResponse,
  status: number,
  title: string,
  content: string,
  script = "",
) {
  res
    .writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    })
    .end(layout(title, content, script));
}

function search(students: boolean) {
  const noun = students ? "учеников" : "заказов";
  return `<section class="panel" aria-label="Поиск ${noun}">
<form class="search" id="support-search" data-list="${students ? "students" : "list"}" method="post">
<label>Поиск<input name="query" type="search" placeholder="${students ? "Подтверждённая почта, ID Telegram или кабинета" : "Почта, номер заказа, платежа или чека"}" autocomplete="off" maxlength="256"></label>
${
  students
    ? ""
    : `<label>Статус заказа<select name="status">
  <option value="">Все заказы</option>
  <option value="awaiting">Ожидают оплаты</option>
  <option value="paid">Оплачены</option>
  <option value="issued">Выданы</option>
  <option value="refunded">С возвратом</option>
  <option value="receipt_missing">Чек ожидается или недоступен</option>
</select></label>`
}
<button type="submit">Найти</button>
</form>
</section>
<p id="search-status" role="status"></p>
<section id="support-orders" aria-label="${students ? "Ученики" : "Заказы"}"></section>
<nav aria-label="Страницы ${noun}">
<button id="previous-orders" class="secondary" type="button" hidden>Предыдущая страница</button>
<button id="next-orders" class="secondary" type="button" hidden>Следующая страница</button>
</nav>
<noscript><p>Для поиска ${noun} включи JavaScript в браузере.</p></noscript>`;
}

const authorNav =
  '<nav aria-label="Навигация"><a href="/author">Раздел автора</a></nav>';

const supportScript = '<script type="module" src="/support.js"></script>';

function money(amount: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
  }).format(amount / 100);
}

const timestampFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
function timestamp(value: string) {
  return `<time datetime="${escapeHtml(value)}">${timestampFormat.format(new Date(value))} UTC</time>`;
}

const connectionName = { tbank: "Т-Банк", test: "Тестовый платёж" };

function attemptLabel(status: string) {
  const labels = new Map([
    ["created", "Создана"],
    ["pending", "Ожидает оплаты"],
    ["authorized", "Средства зарезервированы"],
    ["unknown", "Результат уточняется"],
    ["failed", "Оплата отклонена"],
    ["paid", "Оплата подтверждена"],
    ["refunded", "Возврат подтверждён"],
  ]);
  return labels.get(status) ?? status;
}

function refundLabel(status: string | null) {
  switch (status) {
    case "observed":
      return "Банк подтвердил возврат, ожидается решение поддержки";
    case "pending":
      return "Ожидает подтверждения банка";
    case "confirmed":
      return "Подтверждён банком";
    case "failed":
      return "Банк не подтвердил возврат";
    default:
      return "Возврат не запрошен";
  }
}

function receiptLink(url: string | null) {
  if (!url) return "";
  try {
    const destination = new URL(url);
    if (
      destination.protocol === "https:" &&
      !destination.username &&
      !destination.password
    ) {
      return ` <a href="${escapeHtml(destination.href)}" target="_blank" rel="noopener noreferrer">Открыть чек</a>`;
    }
  } catch {
    return "";
  }
  return "";
}

function records(title: string, entries: string[], empty: string) {
  return `<section class="panel"><h2>${title}</h2>${
    entries.length
      ? `<ul class="records">${entries.map((entry) => `<li>${entry}</li>`).join("")}</ul>`
      : `<p>${empty}</p>`
  }</section>`;
}

function refundControls(payment: SupportDetail["payments"][number]) {
  if (payment.refundStatus === "confirmed" || payment.refundStatus === "failed")
    return "";
  if (payment.refundStatus === "pending") {
    return '<button class="secondary" type="button" data-refresh>Проверить статус</button>';
  }
  const observed = payment.refundStatus === "observed";
  const label = observed
    ? "Подтверждаю отзыв доступа по этому платежу"
    : `Подтверждаю полный возврат ${money(payment.amount)} по этому платежу`;
  return `<details><summary>${observed ? "Решение поддержки" : "Полный возврат"}</summary>
    <form class="refund-form" method="post">
      <input name="connection" type="hidden" value="${payment.connection}">
      <input name="external_id" type="hidden" value="${escapeHtml(payment.externalId)}">
      <label class="checkbox"><input type="checkbox" required>${label}</label>
      <button type="submit">${observed ? "Подтвердить возврат и отозвать основание" : "Запросить возврат"}</button>
      <p role="status"></p>
    </form>
  </details>`;
}

function detailPage(detail: SupportDetail) {
  const { order, attempts, payments, receipts } = detail;
  const attemptsView = records(
    "Попытки оплаты",
    attempts.map(
      (attempt) => `
    <h3>${connectionName[attempt.connection]}</h3>
    <dl><dt>Начата</dt><dd>${timestamp(attempt.createdAt)}</dd>
      <dt>Способ оплаты</dt><dd>${attempt.method === "card" ? "Карта" : attempt.method === "test-once" ? "Тестовая разовая оплата" : escapeHtml(attempt.method)}</dd>
      <dt>Статус</dt><dd>${escapeHtml(attemptLabel(attempt.status))}</dd>
      <dt>Номер попытки</dt><dd>${escapeHtml(attempt.id)}</dd>
      <dt>Номер у провайдера</dt><dd>${escapeHtml(attempt.externalId ?? "Ещё не присвоен")}</dd></dl>
  `,
    ),
    "Попыток оплаты пока нет.",
  );
  const paymentsView = records(
    "Платежи",
    payments.map(
      (payment) => `
    <h3>${money(payment.amount)} · ${connectionName[payment.connection]}</h3>
    <dl><dt>Номер платежа</dt><dd>${escapeHtml(payment.externalId)}</dd>
      <dt>Подтверждён</dt><dd>${timestamp(payment.confirmedAt)}</dd>
      <dt>Попытка оплаты</dt><dd>${escapeHtml(payment.attemptId)}</dd>
      <dt>Возврат</dt><dd>${refundLabel(payment.refundStatus)}</dd></dl>
    ${refundControls(payment)}
  `,
    ),
    "Подтверждённых платежей пока нет.",
  );
  const fiscalLabels = {
    unknown: "Статус не подтверждён",
    pending: "Ожидает фискализации",
    unavailable: "Недоступен",
    issued: "Сформирован",
  };
  const receiptsView = records(
    "Чеки",
    receipts.map(
      (receipt) => `
    <h3>${receipt.kind === "payment" ? "Чек оплаты" : "Чек возврата"}</h3>
    <dl><dt>Фискализация</dt><dd>${fiscalLabels[receipt.status]}${receiptLink(receipt.url)}</dd>
      <dt>Платёж</dt><dd>${connectionName[receipt.connection]} · ${escapeHtml(receipt.externalId)}</dd>
      <dt>Номер чека</dt><dd>${escapeHtml(receipt.documentId ?? "Ещё не получен")}</dd></dl>
  `,
    ),
    payments.length
      ? "Чеки пока недоступны."
      : "Чек появится после подтверждения оплаты.",
  );
  const recovery = order.paid
    ? `<section class="panel">
    <h2>Восстановить кабинет</h2>
    <p>Проверь личность покупателя по независимому подтверждению. Чек помогает найти заказ. Покупатель подтвердит новый свободный адрес кодом из письма.</p>
    <form id="begin-recovery" method="post">
      <input name="id" type="hidden" value="${order.id}">
      <label>Новая почта<input name="email" type="email" maxlength="254" autocomplete="off" autocapitalize="none" required></label>
      <label class="checkbox"><input type="checkbox" required>Я проверил личность покупателя по независимому подтверждению</label>
      <button type="submit">Отправить код на новую почту</button>
      <p role="status"></p>
    </form>
  </section>`
    : "";
  return `<nav aria-label="Навигация"><a href="${supportRoute}">К заказам</a><a href="/author">Раздел автора</a></nav>
  <h1>${escapeHtml(order.title)}</h1>
  ${detail.student ? '<nav aria-label="Разделы карточки"><a href="#student">Ученик</a><a href="#basis">Доступ</a><a href="#finance">Оплата и чеки</a><a href="#history">История</a></nav>' : ""}
  <section class="panel" id="finance"><h2>Заказ</h2><dl>
    <dt>Номер заказа</dt><dd>${escapeHtml(order.id)}</dd>
    <dt>Почта покупателя</dt><dd>${escapeHtml(order.email)}</dd>
    <dt>Кабинет</dt><dd>${escapeHtml(order.accountId)}</dd>
    <dt>Сумма заказа</dt><dd>${money(order.amount)}</dd>
    <dt>Оплата</dt><dd>${order.paid ? "Оплата подтверждена" : "Ожидается оплата"}</dd>
    <dt>Выдача по заказу</dt><dd>${order.refunded ? "Доступ по покупке отозван" : order.issued ? "Доступ выдан" : "Выдача ожидается"}</dd>
  </dl></section>${studentPanel(detail.student, detail.order.accountId)}${attemptsView}${paymentsView}${receiptsView}${recovery}`;
}

export async function serveSupport(req: IncomingMessage, res: ServerResponse) {
  const directory = supportRoute + "/students";
  const listing = req.url === directory;
  const accountRoute = req.url?.startsWith(directory + "/");
  const rawId = req.url?.slice(supportRoute.length + 1);
  const id = z.uuid().safeParse(rawId);
  let account: string | undefined;
  if (accountRoute) {
    try {
      const path = (req.url ?? "").slice(directory.length + 1);
      if (!path.includes("/"))
        account = studentAccountId.safeParse(decodeURIComponent(path)).data;
    } catch {
      account = undefined;
    }
  }
  if (req.url !== supportRoute && !listing && !id.success && !account) {
    send(res, 404, "Заказ не найден", `${authorNav}<p>Заказ не найден.</p>`);
    return;
  }
  let access: number;
  if (account) {
    try {
      const response = await sendSupportCommand(req, {
        action: "student",
        accountId: account,
      });
      if (response.ok) {
        const card = student.parse(await response.json());
        const identity = card.email ?? "Telegram " + card.telegram;
        send(
          res,
          200,
          escapeHtml(identity),
          `<nav><a href="${directory}">К ученикам</a><a href="${supportRoute}">Заказы</a></nav><h1>${escapeHtml(identity)}</h1>${studentPanel(card, account)}`,
          supportScript,
        );
        return;
      }
      access = response.status;
    } catch {
      access = 503;
    }
  } else if (id.success) {
    try {
      const detail = await sendSupportCommand(req, {
        action: "read",
        id: id.data,
      });
      if (detail.ok) {
        const page = supportDetail.parse(await detail.json());
        send(
          res,
          200,
          escapeHtml(page.order.title),
          detailPage(page),
          supportScript,
        );
        return;
      }
      access = detail.status;
    } catch {
      access = 503;
    }
  } else {
    access = await readAuthorAccess(req.headers.cookie);
  }
  const title = listing || account ? "Ученики" : "Поддержка покупателей";
  const heading = `${authorNav}<h1>${escapeHtml(title)}</h1>`;
  switch (access) {
    case 200:
      send(
        res,
        200,
        title,
        heading +
          (listing
            ? `<nav><a href="${supportRoute}">Заказы</a></nav>`
            : `<nav aria-label="Разделы поддержки"><a href="${directory}">Ученики</a><a href="#notice-settings">Настройки уведомлений</a></nav>`) +
          search(listing) +
          (listing ? "" : noticeSettings),
        supportScript,
      );
      return;
    case 401:
      send(
        res,
        401,
        title,
        heading + '<a href="/account">Войди в личный кабинет</a>',
      );
      return;
    case 403:
      send(res, 403, title, heading + "<p>Эта страница доступна автору.</p>");
      return;
    case 404:
      send(
        res,
        404,
        title,
        heading +
          (account ? "<p>Ученик не найден.</p>" : "<p>Заказ не найден.</p>"),
      );
      return;
    default:
      send(
        res,
        503,
        title,
        heading + "<p>Не удалось загрузить страницу. Обнови её позже.</p>",
      );
  }
}

export const recoveryRoute = "/account/recovery";

export function serveRecovery(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? recoveryRoute, "http://localhost");
  const id = z.uuid().safeParse(url.searchParams.get("id"));
  const title = "Восстановление кабинета";
  const heading = `<nav aria-label="Навигация"><a href="/account">Личный кабинет</a></nav><h1>${title}</h1>`;
  if (!id.success) {
    send(
      res,
      400,
      title,
      heading + "<p>Открой ссылку из письма о восстановлении кабинета.</p>",
    );
    return;
  }
  send(
    res,
    200,
    title,
    heading +
      `<section class="panel">
    <form id="confirm-recovery" method="post">
      <input name="id" type="hidden" value="${id.data}">
      <label>Код из письма<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <button type="submit">Подтвердить новый адрес</button>
    </form>
    <p id="recovery-status" role="status"></p>
    <a id="recovery-sign-in" href="/account" hidden>Войти с новой почтой</a>
    <noscript><p>Для подтверждения включи JavaScript в браузере.</p></noscript>
  </section>`,
    supportScript,
  );
}
