import { purchaseSummary, purchaseComponents } from "./purchase-terms.js";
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
function recoveryForm(subject: "accountId" | "id", id: string) {
  return `<section><div class="sh"><h2 class="h2">Восстановить кабинет</h2></div><form class="card adm-form" id="begin-recovery" method="post"><p class="rts">Проверь личность покупателя по независимому подтверждению. ${subject === "id" ? "Чек помогает найти заказ." : "Имя, адрес и чек сами по себе не доказывают владение."} Покупатель подтвердит новый свободный адрес кодом из письма.</p><input name="${subject}" type="hidden" value="${escapeHtml(id)}"><label class="field"><span class="flab">Новая почта</span><input class="inp" name="email" type="email" maxlength="254" autocomplete="off" autocapitalize="none" required></label><label class="adm-check"><input type="checkbox" required>Я проверил личность покупателя по независимому подтверждению</label><button class="btn pri" type="submit">Отправить код на новую почту</button><p class="fine" role="status"></p></form></section>`;
}

function studentPage(account: string, card: Student, query: string) {
  const { form, list } = search(true, query, account);
  return `${back("Ученики", directory).replace("adm-back", "adm-back only-m")}<div class="hide-m">${adminHead("Ученики")}${form}${chips(false)}</div><div class="two" style="margin-top: 16px"><div class="hide-m">${list}</div><div class="aside"><div class="hide-d hide-m sh" style="margin-top: 8px"><h2 class="h2">Карточка ученика</h2></div>${studentPanel(card, account)}${card.purchases.length ? "" : recoveryForm("accountId", account)}</div></div>`;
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

const connectionName = {
  prodamus: "Prodamus",
  tbank: "Т-Банк",
  test: "Тестовый платёж",
};

function attemptLabel(
  status: string,
  connection: SupportDetail["attempts"][number]["connection"],
) {
  // A declined card leaves the link open, so only a closed link fails.
  if (connection === "prodamus" && status === "failed")
    return "Ссылка закрыта без оплаты";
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

function payformReview(attempt: string, amount: number, external?: string) {
  const message = external
    ? "В кабинете Prodamus подтверждён полный возврат " +
      money(amount) +
      ". Отозвать доступ по этой оплате."
    : "В Prodamus проверено, что ссылка закрыта и платежа нет или он полностью возвращён. Разрешить новую оплату.";
  return `<details><summary class="btn sm line">${external ? "Сверить возврат Prodamus" : "Сверить закрытую ссылку"}</summary>
 <form class="refund-form adm-form" method="post">
 <p class="fine">Сначала проверь результат в Prodamus. Эта форма только записывает результат. Если платёж прошёл, а заказа нет, повтори отправку уведомления в Prodamus. Если сумма или валюта платежа другая, сначала верни его полностью.</p>
 <input type="hidden" name="attempt" value="${escapeHtml(attempt)}">
 <input type="hidden" name="amount" value="${amount}">
 ${external ? `<input type="hidden" name="external_id" value="${escapeHtml(external)}">` : ""}
 <label class="adm-check"><input type="checkbox" name="verified" required>${message}</label>
 <button class="btn pri" type="submit">Записать результат</button><p class="fine" role="status"></p></form></details>`;
}
function refundControls(payment: SupportDetail["payments"][number]) {
  if (payment.refundStatus === "confirmed" || payment.refundStatus === "failed")
    return "";
  if (payment.connection === "prodamus")
    return payformReview(payment.attemptId, payment.amount, payment.externalId);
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

function emailRefusal(
  order: string,
  binding: NonNullable<SupportDetail["attempts"][number]["binding"]>,
) {
  const card = binding.last4
    ? "Карта •••• " + binding.last4
    : "Способ оплаты этой подписки";
  if (binding.prohibited) return `<p>${card} · Списания запрещены</p>`;
  return `<details class="club-request"><summary>Запрет списаний по обращению · ${card}</summary>
 <form data-email-refusal="${binding.parent}" method="post" class="adm-form">
 <input type="hidden" name="id" value="${order}">
 <p>Проверь, что покупатель написал про этот заказ. Запрет остановит продление и новые списания по тем же реквизитам. Отправленный банку запрос будет сверен.</p>
 <label class="pcons"><input type="checkbox" name="receivedByEmail" required autocomplete="off"><span>Получен отказ покупателя по почте. Заказ и способ оплаты проверены.</span></label>
 <button type="submit" class="btn sec">Запретить списания</button>
 <p role="status"></p></form></details>`;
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
          : attempt.method === "foreign-card"
            ? "Иностранная карта"
            : attempt.method === "test-once"
              ? "Тестовая разовая оплата"
              : escapeHtml(attempt.method),
      ],
      ["Статус", escapeHtml(attemptLabel(attempt.status, attempt.connection))],
      ["Номер попытки", escapeHtml(attempt.id)],
      [
        "Номер у провайдера",
        escapeHtml(attempt.externalId ?? "Ещё не присвоен"),
      ],
    ])}
    ${attempt.connection === "prodamus" && ["pending", "unknown"].includes(attempt.status) ? payformReview(attempt.id, order.amount) : ""}
    ${attempt.binding ? emailRefusal(order.id, attempt.binding) : ""}
    ${attempt.acceptance ? `<details class="purchase-terms"><summary>Принятие оферты · редакция ${attempt.acceptance.edition}</summary><p>${escapeHtml(attempt.acceptance.acceptedAt)} · ${escapeHtml(attempt.acceptance.label)}</p>${purchaseComponents(attempt.acceptance.parts)}${purchaseSummary(attempt.acceptance)}</details>` : ""}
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
  const recovery = order.paid ? recoveryForm("id", order.id) : "";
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
      ["Почта покупателя", escapeHtml(order.email ?? "Без почты")],
      ["Кабинет", escapeHtml(order.accountId)],
      ["Сумма заказа", money(order.amount)],
      ["Оплата", order.paid ? "Оплата подтверждена" : "Ожидается оплата"],
      ["Выдача по заказу", delivery],
    ],
  )}</section>${order.paid && order.parts?.some((p) => p.kind === "course") && !attempts.some((a) => a.acceptance) ? "<p>Сведения о принятии оферты не сохранены.</p>" : ""}${attemptsView}${paymentsView}${receiptsView}${recovery}</div>${card}</div>`;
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
        clubTerms: true,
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

export { recoveryRoute, serveRecovery } from "./recovery-page.js";
