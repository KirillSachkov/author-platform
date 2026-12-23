import { price, cadence } from "../../packages/contracts/club-agreement.js";
export { price, cadence };
import {
  recurringClub,
  orderView,
  extendedClubPlans,
  renewsAutomatically,
  type offer,
  type OrderView,
  type Part,
} from "../../packages/contracts/commerce.js";
import type { z } from "zod";
import { longDate, plural } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export type Offer = z.infer<typeof offer>;
export const renewalMessages = {
  pending: "Ждём подтверждения оплаты и привязки карты",
  binding_missing: "Клуб оплачен. Банк пока не подтвердил привязку карты",
  reconciling: "Уточняем результат списания в банке",
};
export const orderStates = {
  awaiting: "Ждём оплату",
  unknown: "Проверяем оплату",
  failed: "Оплата не прошла",
  paid: "Оплачено, открываем доступ",
  issued: "Оплачено",
  refunded: "Возврат подтверждён",
};

export async function readOrders(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/commerce/orders", process.env.API_URL),
    {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!reply.ok) throw new Error("Orders unavailable");
  return orderView.array().parse(await reply.json());
}
export function restoreUntil(iso: string) {
  const date = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Europe/Moscow",
  }).format(new Date(iso));
  return `до ${date} мск`;
}
export const clubPart = (parts: Part[]) =>
  parts.find((part) => part.kind === "club");
export const coursesIn = (item: { parts: Part[] }) =>
  item.parts.filter((part) => part.kind === "course");
export function clubTerm(months: 1 | 6 | 12 | null) {
  if (months === null) return "Бессрочно";
  return { 1: "Месяц", 6: "6 месяцев", 12: "Год" }[months];
}
export function clubTariffs<T extends { parts: Part[] }>(offers: T[]) {
  const order = (o: T) => clubPart(o.parts)?.months ?? Infinity;
  return offers
    .filter((o) => clubPart(o.parts))
    .sort((a, b) =>
      order(a) === order(b)
        ? Number(recurringClub(b.parts)) - Number(recurringClub(a.parts))
        : order(a) - order(b),
    );
}
export function tariffTerms(o: { parts: Part[]; amount: number }) {
  const discount = discountTerms(clubPart(o.parts), o.amount);
  const mode = recurringClub(o.parts) ? "С автопродлением" : "Разовая оплата";
  return [mode, discount.replace(/\.$/, "")].filter(Boolean).join(". ");
}
export function limitedPayments(
  periods: number,
  amount: number,
  regularAmount: number,
  months: 1 | 6 | 12,
  stage: "new" | "remaining",
) {
  const count = plural(periods, ["платёж", "платежа", "платежей"]);
  const label =
    stage === "remaining"
      ? `Ещё ${count} со скидкой`
      : periods === 1
        ? "Первый платёж"
        : count;
  const first = `${label} ${periods === 1 ? "–" : "по"} ${price(amount)}`;
  return `${first}, затем по ${price(regularAmount)} ${cadence(months)}`;
}
export function discountTerms(
  part:
    | Pick<
        NonNullable<ReturnType<typeof clubPart>>,
        "discount" | "months" | "recurring"
      >
    | undefined,
  amount: number,
) {
  if (!part?.discount) return "";
  const { discount } = part;
  if (discount.periods === null)
    return `До прерывания подписки – ${price(amount)} вместо ${price(discount.regularAmount)}.`;
  if (part.months === null || !renewsAutomatically(part))
    return `Обычная цена – ${price(discount.regularAmount)}.`;
  return (
    limitedPayments(
      discount.periods,
      amount,
      discount.regularAmount,
      part.months,
      "new",
    ) + "."
  );
}
export function partTerm(part: Part) {
  if (part.kind === "club") return clubTerm(part.months);
  return part.days === null
    ? "Навсегда"
    : plural(part.days, ["день", "дня", "дней"]);
}
export const partKind = (part: Part) =>
  ({ course: "Курс", community: "Сообщество", club: "Клуб" })[part.kind];
export const partRoute = (part: Part) =>
  part.kind === "course"
    ? `/courses/${part.id}?published=1`
    : part.kind === "community"
      ? "/communities/" + part.id.toLowerCase()
      : "/club";
export function orderTitle(order: { title: string; parts: Part[] }) {
  const club = clubPart(order.parts);
  return club ? "Клуб · " + clubTerm(club.months).toLowerCase() : order.title;
}

const unfinished = new Set(["awaiting", "unknown", "failed", "paid"]);
const stripDays = 3;
// Home reminds about the latest purchase that has not reached its result.
export function paymentStrip(orders: OrderView[] | null, now = Date.now()) {
  const order = orders?.find(
    (o) =>
      unfinished.has(o.state) &&
      !o.openCourse &&
      !o.automatic &&
      (o.state === "unknown" ||
        o.state === "paid" ||
        (o.placed && now - Date.parse(o.placed) < stripDays * 86400000)) &&
      !orders.some(
        (later) =>
          later.paid &&
          later.offer === o.offer &&
          (later.paidAt ?? "") > (o.placed ?? ""),
      ),
  );
  if (!order) return "";
  const ok = order.state === "paid";
  const bad = order.state === "failed";
  const mark = ok
    ? icon("check", 18)
    : bad
      ? icon("cross", 18)
      : '<span class="pspin" aria-hidden="true"></span>';
  return `<a class="pstrip${ok ? " ok" : bad ? " bad" : ""}" href="/orders/${order.id}?return=payment">${mark}<span class="rt"><b>${h(clubPart(order.parts) ? "Клуб" : order.title)}</b><span>${ok ? "Оплачено" : orderStates[order.state]}</span></span>${icon("chevron", 18)}</a>`;
}
export function orderDate(order: OrderView) {
  const date = order.paidAt ?? order.placed;
  return date ? longDate(date) : "";
}
