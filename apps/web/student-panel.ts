import { grantForm } from "./grant-form.js";
import type { SupportDetail } from "../../packages/contracts/support.js";
import { adminDate, adminTitle, emptyRow } from "./admin-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { eventLabels } from "./event-page.js";

const labels: Record<string, string> = {
  delivery_failure: "Сбой доставки напоминания",
  refund_failure: "Требуется проверка возврата",
  course_sale: "Сообщение о покупке курса",
  club_sale: "Сообщение о покупке клуба",
  renewal: "Сообщение о продлении",
  group_reminder: "Приглашение в группу",
  link_email: "Письмо о подключении Telegram",
  manual_grant: "Ручная выдача",
  manual_extend: "Продление выдачи",
  active: "Активна",
  cancelled: "Отключена",
  declined: "Отклонена",
  prepaid: "Предоплата",
  refunded: "Возврат",
  confirmed: "Подтверждён",
  failed: "Отклонён",
  manual_revoke: "Ручной отзыв",
  delivered: "Выполнено",
  rejected: "Отклонено",
  unknown: "Исход неизвестен",
  skipped: "Пропущено",
  pending: "В очереди",
  outside: "Ещё не вступил",
  member: "Участвует",
  restricted: "Участие ограничено",
  unavailable: "Статус недоступен",
  preparing: "Ожидает подключения Telegram",
  requested: "Заявка на рассмотрении",
  direct: "Личная выдача",
  publication: "Выдача через бот",
  migration: "Перенос курса",
  membership: "Членство в клубе",
  material: "Материал",
  course: "Курс",
  community: "Сообщество",
  club: "Клуб",
};
const label = (s: string) => h(labels[s] ?? eventLabels[s] ?? s);

const date = (value: string, time = false) => {
  const at = new Date(value);
  return Number.isNaN(at.getTime())
    ? h(value)
    : `<time datetime="${h(at.toISOString())}">${adminDate(at.toISOString(), { day: "numeric", month: "long", year: "numeric", ...(time ? { hour: "2-digit" as const, minute: "2-digit" as const } : {}) })}</time>`;
};

function actionForm(
  account: string,
  action: string,
  fields: string,
  button: string,
  tone = "sec",
) {
  return `<form class="adm-form" data-student-action="${action}" data-account="${h(account)}" method="post">${fields}<button class="btn sm ${tone}" type="submit">${button}</button><p class="fine" role="status"></p></form>`;
}
const field = (key: string, value: string) =>
  `<input type="hidden" name="${key}" value="${h(value)}">`;
const notice = (name: string, title: string, sub: string) =>
  `<label class="row"><span class="pl">${workIcon("bell", 18)}</span><span class="rt"><span class="rtt">${title}</span><span class="rts">${sub}</span></span><input class="sw" type="checkbox" role="switch" name="${name}" disabled></label>`;
export const noticeSettings = `<section id="notice-settings">${adminTitle("Письма и уведомления")}<form id="owner-notices" method="post"><div class="rows">${notice("sales", "Новые покупки", "Личные сообщения о продажах, в Telegram")}${notice("renewals", "Продления клуба", "Личные сообщения о продажах, в Telegram")}</div><button class="btn sec" style="margin-top: 10px" type="submit" disabled>Сохранить</button><p class="fine" role="status"></p></form></section>`;

type Basis = NonNullable<SupportDetail["student"]>["bases"][number];
const origin = (b: Basis) =>
  b.source ? label(b.source) : b.manual ? "Ручная выдача" : "Покупка";
function basisRow(b: Basis) {
  const club = b.rights.some((r) => r.kind === "club" && r.active);
  const terms = new Set(b.rights.filter((r) => r.active).map((r) => r.expires));
  const [until] = terms;
  const term =
    terms.size > 1 ? "Разные сроки" : until ? "до " + date(until) : "бессрочно";
  return `<div class="row"><span class="pl${club ? " gold" : ""}">${workIcon(club ? "crown" : "grid", 16)}</span><span class="rt"><span class="rtt">${h(b.title)}</span><span class="rts">${origin(b)} · ${term}</span></span></div>`;
}
function basisDetails(b: Basis, account: string) {
  return `<div class="row"><div class="rt"><span class="rtt">${h(b.title)}</span><span class="rts">${origin(b)} · ${h(b.id)}</span>${b.reason ? `<span class="rts">${h(b.reason)}${b.startsAt ? " · с " + date(b.startsAt, true) : ""}</span>` : ""}${b.rights.map((r) => `<span class="rts">${r.label ? h(r.label) : label(r.kind)} · ${h(r.target)} · ${r.active ? "Действует" : b.revoked ? "Отозвано" : b.startsAt && Date.parse(b.startsAt) > Date.now() ? "Запланировано" : "Срок истёк"}${r.expires ? " · " + date(r.expires) : " · бессрочно"}</span>`).join("")}${
    b.manual &&
    !b.revoked &&
    b.offer &&
    b.rights.some(
      (r) => r.expires && (r.active || Date.parse(r.expires) > Date.now()),
    )
      ? `<details><summary class="link">Продлить выдачу</summary>${grantForm(account, [{ id: b.offer, title: b.title }], b.id)}</details>`
      : ""
  }${
    b.manual && !b.revoked
      ? actionForm(
          account,
          "revoke",
          field("basis", b.id) +
            '<label class="adm-check"><input type="checkbox" required>Подтверждаю отзыв этого основания</label>',
          "Отозвать основание",
          "line",
        )
      : ""
  }</div></div>`;
}
export function studentPanel(
  s: SupportDetail["student"],
  account: string,
  // The order's own page already holds its refund.
  withOrder = false,
) {
  if (!s) return "";
  const identity = s.email ?? "Telegram " + s.telegram;
  const active = s.bases.filter(
    (b) => !b.revoked && b.rights.some((r) => r.active),
  );
  const member = active.some((b) =>
    b.rights.some((r) => r.kind === "club" && r.active),
  );
  const purchase = s.purchases[0];
  const actions = [
    s.offers.length
      ? '<a class="btn sm sec" href="#grant">Выдать доступ</a>'
      : "",
    s.telegram
      ? `<a class="btn sm sec" href="tg://user?id=${h(s.telegram)}">Написать в Telegram</a>`
      : "",
    withOrder
      ? '<a class="btn sm line" href="#payments">Вернуть платёж</a>'
      : purchase
        ? `<a class="btn sm line" href="/author/support/${purchase.id}#payments">Вернуть платёж</a>`
        : "",
  ].join("");
  const remind = s.telegram
    ? ""
    : s.email && active.length
      ? actionForm(
          account,
          "remind",
          `<p class="rts">Напоминание о подключении на ${h(s.email)}</p>`,
          "Напомнить по почте",
        )
      : s.email
        ? ""
        : '<p class="rts">Подтверждённой почты нет.</p>';
  return `<section class="card adm-stack" id="student" aria-label="Ученик"><div style="display: flex; gap: 12px; align-items: center"><span class="av${member ? " gold" : ""}" style="width: 52px; height: 52px">${h(identity.charAt(0).toUpperCase())}</span><span class="rt"><h2 class="h2 adm-cut">${h(identity)}</h2><span class="rts">${s.telegram ? "Telegram привязан" : "Telegram не подключён"}</span></span></div>
<div class="rows">${active.map(basisRow).join("") || emptyRow("Действующего доступа нет.")}</div>
${actions ? `<div style="display: flex; gap: 8px; flex-wrap: wrap">${actions}</div>` : ""}${remind}</section>
<section id="basis">${adminTitle("Основания доступа")}<div class="rows">${s.bases.map((b) => basisDetails(b, account)).join("") || emptyRow("Оснований пока нет.")}</div></section>
${s.offers.length ? `<section class="card adm-after" id="grant">${adminTitle("Выдать доступ одному или нескольким ученикам")}${grantForm(account, s.offers)}</section>` : ""}
${studentActivity(s)}
<section>${adminTitle("Сообщества")}<div class="rows">${s.groups.map((g) => `<div class="row"><span class="pl tg">${workIcon("chat", 16)}</span><div class="rt"><span class="rtt">${h(g.title)}</span><span class="rts">${label(g.state)}</span>${s.telegram && g.state === "outside" ? actionForm(account, "remind", field("group", g.id), "Напомнить о вступлении") : ""}</div></div>`).join("") || emptyRow("Сообществ с действующим доступом нет.")}</div></section>
<section>${adminTitle("Покупки ученика")}<div class="rows">${s.purchases.map((p) => `<a class="row" href="/author/support/${p.id}"><span class="rt"><span class="rtt">${h(p.title)}</span></span><span class="link">Открыть</span></a>`).join("") || emptyRow("Покупок пока нет.")}</div></section>
<section id="history">${adminTitle("История ученика")}<div class="rows">${s.history.map((e) => `<div class="row"><span class="rt"><span class="rtt">${label(e.kind)}${e.state ? " · " + label(e.state) : ""}</span><span class="rts">${date(e.at, true)}</span></span></div>`).join("") || emptyRow("Записей пока нет.")}</div></section>`;
}

function studentActivity(s: NonNullable<SupportDetail["student"]>) {
  const money = (amount: number) =>
    new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency: "RUB",
    }).format(amount / 100);
  const section = (title: string, rows: string[] | undefined) =>
    rows?.length
      ? `<section>${adminTitle(title)}<div class="rows">${rows.join("")}</div></section>`
      : "";
  const row = (name: string, description: string) =>
    `<div class="row"><div class="rt"><span class="rtt">${name}</span><span class="rts">${description}</span></div></div>`;
  return [
    section(
      "Почему доступны материалы",
      s.materials?.map((m) => row(h(m.title), m.sources.map(h).join(" · "))),
    ),
    section(
      "Изменения доступа",
      s.changes?.map((c) =>
        row(
          label(c.kind) + " · " + h(c.title),
          [
            date(c.at, true),
            c.reason && h(c.reason),
            c.expires && "до " + date(c.expires, true),
            c.actor && "Автор " + h(c.actor),
            h(c.basis),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      ),
    ),
    section(
      "Подписки",
      s.subscriptions?.map((c) =>
        row(
          label(c.state) + " · " + money(c.amount),
          "С " +
            date(c.agreed, true) +
            (c.nextDue ? " · Списание " + date(c.nextDue, true) : "") +
            (c.stopped ? " · Остановлена " + date(c.stopped, true) : ""),
        ),
      ),
    ),
    section(
      "Платежи ученика",
      s.payments?.map((p) =>
        row(
          `<a href="/author/support/${p.order}">${money(p.amount)}</a>`,
          date(p.at, true) +
            (p.refund ? " · Возврат · " + label(p.refund) : ""),
        ),
      ),
    ),
    section(
      "Прогресс",
      s.progress?.map((p) =>
        row(h(p.title), p.completed ? "Пройдено" : "Начато"),
      ),
    ),
  ].join("");
}
