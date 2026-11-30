import type { SupportDetail } from "../../packages/contracts/support.js";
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
  membership: "Членство в клубе",
  material: "Материал",
  course: "Курс",
  community: "Сообщество",
  club: "Клуб",
};
const label = (s: string) => h(labels[s] ?? eventLabels[s] ?? s);

function actionForm(
  order: string,
  action: string,
  fields: string,
  button: string,
) {
  return `<form data-student-action="${action}" data-order="${order}" method="post">${fields}<button type="submit">${button}</button><p role="status"></p></form>`;
}
const field = (key: string, value: string) =>
  `<input type="hidden" name="${key}" value="${h(value)}">`;
export const noticeSettings = `<section class="panel" id="notice-settings"><h2>Личные сообщения о продажах</h2><form id="owner-notices" method="post"><label class="checkbox"><input type="checkbox" name="sales" disabled>Новые покупки курса и клуба</label><label class="checkbox"><input type="checkbox" name="renewals" disabled>Успешные продления клуба</label><button type="submit" disabled>Сохранить</button><p role="status"></p></form></section>`;
export function studentPanel(detail: SupportDetail) {
  const s = detail.student;
  if (!s) return "";
  const order = detail.order.id;
  return `<section class="panel" id="student"><h2>Ученик</h2>
 ${s.telegram ? `<a href="tg://user?id=${h(s.telegram)}">Написать в Telegram</a>` : `<p>Telegram не подключён.</p>${s.email && s.bases.some((b) => b.rights.some((r) => r.active)) ? actionForm(order, "remind", `<p>Напоминание о подключении на ${h(s.email)}</p>`, "Напомнить по почте") : s.email ? "" : "<p>Подтверждённой почты нет.</p>"}`}
 <h3>Сообщества</h3>${s.groups.length ? `<ul>${s.groups.map((g) => `<li>${h(g.title)} · ${label(g.state)}${s.telegram && g.state === "outside" ? actionForm(order, "remind", field("group", g.id), "Напомнить о вступлении") : ""}</li>`).join("")}</ul>` : "<p>Сообществ с действующим доступом нет.</p>"}
 <h3>Покупки ученика</h3><ul>${s.purchases.map((p) => `<li><a href="/author/support/${p.id}">${h(p.title)}</a></li>`).join("")}</ul></section>
 <section class="panel" id="basis"><h2>Основания доступа</h2><ul class="records">${s.bases.map((b) => `<li><h3>${h(b.title)}</h3><p>${b.source ? label(b.source) : b.manual ? "Ручная выдача" : "Покупка"} · ${h(b.id)}</p>${b.rights.map((r) => `<p>${label(r.kind)} · ${h(r.target)} · ${r.active ? "Действует" : b.revoked ? "Отозвано" : "Срок истёк"}${r.expires ? " · " + h(r.expires) : ""}</p>`).join("")}${b.manual && !b.revoked ? actionForm(order, "revoke", field("basis", b.id) + '<label class="checkbox"><input type="checkbox" required>Подтверждаю отзыв этого основания</label>', "Отозвать основание") : ""}</li>`).join("")}</ul>
 ${s.offers.length ? actionForm(order, "grant", `<label>Продукт и условия доступа<select name="offer">${s.offers.map((o) => `<option value="${o.id}">${h(o.title)}</option>`).join("")}</select></label>`, "Выдать доступ") : ""}</section>
 <section class="panel" id="history"><h2>История ученика</h2><ul>${s.history.map((e) => `<li>${h(e.at)} · ${label(e.kind)}${e.state ? " · " + label(e.state) : ""}</li>`).join("")}</ul></section>`;
}
