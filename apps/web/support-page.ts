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
import { studentPanel } from "./student-panel.js";
import {
  adminHead,
  adminShell,
  closedPage,
  emptyRow,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml } from "./html.js";

type Student = z.infer<typeof student>;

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

function sendSupport(
  res: ServerResponse,
  status: number,
  title: string,
  body: string,
) {
  res.setHeader("Referrer-Policy", "no-referrer");
  sendAdmin(
    res,
    status,
    adminShell({
      title,
      active: "students",
      scripts: ["/support.js"],
      body,
    }),
  );
}
const directory = supportRoute + "/students";
const ordersRoute = supportRoute + "/orders";

function chips(orders: boolean) {
  const chip = (label: string, route: string, on: boolean) =>
    `<a class="chip${on ? " on" : ""}" href="${route}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<nav class="chips" style="margin-top: 10px" aria-label="Разделы поддержки">${chip("Ученики", directory, !orders)}${chip("Заказы", ordersRoute, orders)}<a class="chip" href="/author/settings#notice-settings">Уведомления о продажах</a></nav>`;
}
const statuses = [
  ["", "Все заказы"],
  ["awaiting", "Ожидают оплаты"],
  ["paid", "Оплачены"],
  ["issued", "Выданы"],
  ["refunded", "С возвратом"],
  ["receipt_missing", "Чек ожидается или недоступен"],
] as const;

function search(students: boolean, query: string, selected = "") {
  const noun = students ? "учеников" : "заказов";
  const placeholder = students
    ? "Подтверждённая почта, ID Telegram или кабинета"
    : "Почта, номер заказа, платежа или чека";
  return {
    form: `<form id="support-search" data-list="${students ? "students" : "list"}" method="post" aria-label="Поиск ${noun}"><div style="display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap"><span class="inp ph" style="flex: 1; min-width: 220px">${workIcon("search", 18)}<input class="adm-in" name="query" type="search" value="${escapeHtml(query)}" placeholder="${placeholder}" aria-label="Поиск" autocomplete="off" maxlength="256"></span><button class="adm-sr" type="submit">Найти</button></div></form>`,
    statuses: students
      ? ""
      : `<div class="chips" style="margin-top: 10px" role="radiogroup" aria-label="Статус заказа">${statuses.map(([key, label]) => `<label class="chip"><input class="adm-sr" type="radio" name="status" form="support-search" value="${key}"${key ? "" : " checked"}>${label}</label>`).join("")}</div>`,
    list: `<p class="fine adm-note" id="search-status" role="status"></p><section id="support-orders" data-selected="${escapeHtml(selected)}" aria-label="${students ? "Ученики" : "Заказы"}"></section><nav class="adm-pages" aria-label="Страницы ${noun}"><button id="previous-orders" class="btn sm sec" type="button" hidden>Предыдущая страница</button><button id="next-orders" class="btn sm sec" type="button" hidden>Следующая страница</button></nav><noscript><p class="fine">Для поиска ${noun} включи JavaScript в браузере.</p></noscript>`,
  };
}

const back = (label: string, route: string) =>
  `<a class="link adm-back" href="${route}">${workIcon("back", 18)}${label}</a>`;
const facts = (rows: (readonly [string, string])[]) =>
  `<dl>${rows.map(([name, value]) => `<div class="sum"><dt class="mut">${name}</dt><dd>${value}</dd></div>`).join("")}</dl>`;

function listPage(students: boolean, query: string) {
  const { form, list, statuses } = search(students, query);
  return `${adminHead(students ? "Ученики" : "Заказы")}${form}${chips(!students)}${statuses}<div style="margin-top: 16px">${list}</div>`;
}
function studentPage(account: string, card: Student, query: string) {
  const { form, list } = search(true, query, account);
  return `${back("Ученики", directory).replace("adm-back", "adm-back only-m")}<div class="hide-m">${adminHead("Ученики")}${form}${chips(false)}</div><div class="two" style="margin-top: 16px"><div class="hide-m">${list}</div><div class="aside"><div class="hide-d hide-m sh" style="margin-top: 8px"><h2 class="h2">Карточка ученика</h2></div>${studentPanel(card, account)}</div></div>`;
}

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

function records(title: string, entries: string[], empty: string, id = "") {
  return `<section${id ? ` id="${id}"` : ""}><div class="sh"><h2 class="h2">${title}</h2></div>${
    entries.length
      ? entries
          .map((entry) => `<div class="card adm-record">${entry}</div>`)
          .join("")
      : `<div class="rows">${emptyRow(empty)}</div>`
  }</section>`;
}

function refundControls(payment: SupportDetail["payments"][number]) {
  if (payment.refundStatus === "confirmed" || payment.refundStatus === "failed")
    return "";
  if (payment.refundStatus === "pending") {
    return '<button class="btn sm sec" type="button" data-refresh>Проверить статус</button>';
  }
  const observed = payment.refundStatus === "observed";
  const label = observed
    ? "Подтверждаю отзыв доступа по этому платежу"
    : `Подтверждаю полный возврат ${money(payment.amount)} по этому платежу`;
  return `<details><summary class="btn sm line">${observed ? "Решение поддержки" : "Вернуть платёж"}</summary>
    <form class="refund-form adm-form" method="post">
      <input name="connection" type="hidden" value="${payment.connection}">
      <input name="external_id" type="hidden" value="${escapeHtml(payment.externalId)}">
      <label class="adm-check"><input type="checkbox" required>${label}</label>
      <button class="btn pri" type="submit">${observed ? "Подтвердить возврат и отозвать основание" : "Запросить возврат"}</button>
      <p class="fine" role="status"></p>
    </form>
  </details>`;
}

function detailPage(detail: SupportDetail) {
  const { order, attempts, payments, receipts } = detail;
  const attemptsView = records(
    "Попытки оплаты",
    attempts.map(
      (attempt) => `
    <h3 class="rtt">${connectionName[attempt.connection]}</h3>
    ${facts([
      ["Начата", timestamp(attempt.createdAt)],
      [
        "Способ оплаты",
        attempt.method === "card"
          ? "Карта"
          : attempt.method === "test-once"
            ? "Тестовая разовая оплата"
            : escapeHtml(attempt.method),
      ],
      ["Статус", escapeHtml(attemptLabel(attempt.status))],
      ["Номер попытки", escapeHtml(attempt.id)],
      [
        "Номер у провайдера",
        escapeHtml(attempt.externalId ?? "Ещё не присвоен"),
      ],
    ])}
  `,
    ),
    "Попыток оплаты пока нет.",
  );
  const paymentsView = records(
    "Платежи",
    payments.map(
      (payment) => `
    <h3 class="rtt">${money(payment.amount)} · ${connectionName[payment.connection]}</h3>
    ${facts([
      ["Номер платежа", escapeHtml(payment.externalId)],
      ["Подтверждён", timestamp(payment.confirmedAt)],
      ["Попытка оплаты", escapeHtml(payment.attemptId)],
      ["Возврат", refundLabel(payment.refundStatus)],
    ])}
    ${refundControls(payment)}
  `,
    ),
    "Подтверждённых платежей пока нет.",
    "payments",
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
    <h3 class="rtt">${receipt.kind === "payment" ? "Чек оплаты" : "Чек возврата"}</h3>
    ${facts([
      ["Фискализация", fiscalLabels[receipt.status] + receiptLink(receipt.url)],
      [
        "Платёж",
        `${connectionName[receipt.connection]} · ${escapeHtml(receipt.externalId)}`,
      ],
      ["Номер чека", escapeHtml(receipt.documentId ?? "Ещё не получен")],
    ])}
  `,
    ),
    payments.length
      ? "Чеки пока недоступны."
      : "Чек появится после подтверждения оплаты.",
  );
  const recovery = order.paid
    ? `<section><div class="sh"><h2 class="h2">Восстановить кабинет</h2></div><form class="card adm-form" id="begin-recovery" method="post"><p class="rts">Проверь личность покупателя по независимому подтверждению. Чек помогает найти заказ. Покупатель подтвердит новый свободный адрес кодом из письма.</p><input name="id" type="hidden" value="${order.id}"><label class="field"><span class="flab">Новая почта</span><input class="inp" name="email" type="email" maxlength="254" autocomplete="off" autocapitalize="none" required></label><label class="adm-check"><input type="checkbox" required>Я проверил личность покупателя по независимому подтверждению</label><button class="btn pri" type="submit">Отправить код на новую почту</button><p class="fine" role="status"></p></form></section>`
    : "";
  const delivery = order.refunded
    ? "Доступ по покупке отозван"
    : order.issued
      ? "Доступ выдан"
      : "Выдача ожидается";
  const badge = order.refunded
    ? '<span class="badge err">Возврат</span>'
    : order.paid
      ? '<span class="badge ok">Оплачено</span>'
      : '<span class="badge line">Ожидает оплаты</span>';
  const card = detail.student
    ? `<div class="aside">${studentPanel(detail.student, order.accountId, true)}</div>`
    : "";
  return `${back("Заказы", ordersRoute)}${adminHead(order.title, badge)}
  ${detail.student ? '<nav class="chips" style="margin-top: 14px" aria-label="Разделы карточки"><a class="chip" href="#finance">Оплата и чеки</a><a class="chip" href="#student">Ученик</a><a class="chip" href="#basis">Доступ</a><a class="chip" href="#history">История</a></nav>' : ""}
  <div class="two" style="margin-top: 16px"><div><section class="card" id="finance"><h2 class="h2">Заказ</h2>${facts(
    [
      ["Номер заказа", escapeHtml(order.id)],
      ["Почта покупателя", escapeHtml(order.email)],
      ["Кабинет", escapeHtml(order.accountId)],
      ["Сумма заказа", money(order.amount)],
      ["Оплата", order.paid ? "Оплата подтверждена" : "Ожидается оплата"],
      ["Выдача по заказу", delivery],
    ],
  )}</section>${attemptsView}${paymentsView}${receiptsView}${recovery}</div>${card}</div>`;
}

export async function serveSupport(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? supportRoute, "http://localhost");
  const path = url.pathname;
  const query = (url.searchParams.get("q") ?? "").slice(0, 256);
  const orders = path === ordersRoute;
  const listing = orders || path === supportRoute || path === directory;
  const id = z.uuid().safeParse(path.slice(supportRoute.length + 1));
  let account: string | undefined;
  if (path.startsWith(directory + "/")) {
    try {
      const rest = path.slice(directory.length + 1);
      if (!rest.includes("/"))
        account = studentAccountId.safeParse(decodeURIComponent(rest)).data;
    } catch {
      account = undefined;
    }
  }
  if (!listing && !id.success && !account) {
    sendAdmin(
      res,
      404,
      closedPage("Заказ не найден", "Проверь ссылку на заказ."),
    );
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
        sendSupport(
          res,
          200,
          card.email ?? "Telegram " + card.telegram,
          studentPage(account, card, query),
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
        sendSupport(res, 200, page.order.title, detailPage(page));
        return;
      }
      access = detail.status;
    } catch {
      access = 503;
    }
  } else {
    access = await readAuthorAccess(req.headers.cookie);
  }
  if (access === 200) {
    sendSupport(
      res,
      200,
      orders ? "Заказы" : "Ученики",
      listPage(!orders, query),
    );
    return;
  }
  if (access === 404) {
    sendAdmin(
      res,
      404,
      account
        ? closedPage("Ученик не найден", "Проверь ссылку на ученика.")
        : closedPage("Заказ не найден", "Проверь ссылку на заказ."),
    );
    return;
  }
  sendClosed(
    res,
    access === 401 || access === 403 ? access : 503,
    "Эта страница доступна автору.",
  );
}

const supportScript = '<script type="module" src="/support.js"></script>';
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
