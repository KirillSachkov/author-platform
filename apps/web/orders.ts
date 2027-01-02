import {
  price,
  cadence,
  membershipDate,
} from "../../packages/contracts/club-agreement.js";
export { price, cadence };
import {
  orderView,
  type ClubMonths,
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
  dateMoved: "дата следующего списания сдвинулась после согласия",
};
/** The nearest charge in one phrase. A term longer than a month says how often it repeats. */
export const nextCharge = (
  amount: number,
  date: string,
  months: ClubMonths = 1,
) =>
  `${price(amount)} спишем ${membershipDate(date)}${months === 1 ? "" : `, дальше ${cadence(months)}`}`;
/** As long as an unpaid link holds its order: `payformSettledHours` of the server. */
export const foreignLinkWait = "30 часов";
export const foreignLinkHold = `Списание ждёт результата оплаты зарубежной картой. Если платежа не было, ссылка закроется сама не позже чем через ${foreignLinkWait}.`;
export const orderStates = {
  awaiting: "Не оплачен",
  unknown: "Проверяем оплату",
  failed: "Оплата не прошла",
  paid: "Оплачено, открываем доступ",
  issued: "Оплачено",
  refunded: "Возврат подтверждён",
};

export const orderState = (
  o: Pick<OrderView, "state" | "expired" | "formEnd">,
) =>
  o.expired
    ? "Время на оплату вышло"
    : orderStates[o.formEnd ? "awaiting" : o.state];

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
export function clubTerm(months: ClubMonths | null) {
  if (months === null) return "Бессрочно";
  return { 1: "Месяц", 3: "3 месяца", 6: "6 месяцев", 12: "Год" }[months];
}
export function limitedPayments(
  periods: number,
  amount: number,
  regularAmount: number,
  months: ClubMonths,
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

/** The club payment that the buyer has begun and that has no result yet. */
export const begunClub = (orders: OrderView[]) =>
  orders.find(
    (o) =>
      clubPart(o.parts) &&
      !o.automatic &&
      (o.state === "unknown" || (o.state === "awaiting" && o.formOpen)),
  );
const unfinished = new Set(["awaiting", "unknown", "failed", "paid"]);
const stripDays = 3;
/** The latest purchase that has not reached its result: home reminds about it. */
export const unfinishedPurchase = (
  orders: OrderView[] | null,
  now = Date.now(),
) =>
  orders?.find(
    (o) =>
      unfinished.has(o.state) &&
      !o.openCourse &&
      !o.automatic &&
      (o.state === "unknown" ||
        o.state === "paid" ||
        o.formOpen ||
        (o.placed && now - Date.parse(o.placed) < stripDays * 86400000)) &&
      !orders.some(
        (later) =>
          later.id !== o.id &&
          later.paid &&
          later.offer === o.offer &&
          (later.paidAt ?? "") > (o.placed ?? ""),
      ),
  );
/** What home knows of the purchases. A club order on its way takes the place of the offer. */
export function homePurchases(orders: OrderView[] | null, now = Date.now()) {
  const latest = unfinishedPurchase(orders, now);
  const clubs = orders?.filter((o) => clubPart(o.parts) && !o.automatic) ?? [];
  // While a payment is opening the club, another one cannot be made.
  const opening = clubs.find((o) => o.state === "paid");
  const club =
    opening ??
    begunClub(clubs) ??
    // A plan that has left the sale cannot be paid any more, so the club is offered again.
    ((latest?.state === "awaiting" || latest?.formEnd) &&
    !latest.saleClosed &&
    !latest.link
      ? clubs.find((o) => o === latest)
      : undefined);
  const other = latest && !(opening && clubPart(latest.parts)) ? latest : null;
  return {
    payment: [...new Set([other, club])].map(strip).join(""),
    clubOrder: !!club,
    purchased: !!orders?.some((o) => o.paid),
  };
}
function strip(order: OrderView | null | undefined) {
  if (!order) return "";
  const ok = order.state === "paid";
  const bad = order.state === "failed" && !order.formEnd;
  const begun = order.state === "awaiting" || !!order.formEnd;
  const mark = ok
    ? icon("check", 18)
    : bad
      ? icon("cross", 18)
      : begun
        ? icon("card", 18)
        : icon("bank", 18);
  const text = ok
    ? "Оплачено"
    : begun
      ? order.formOpen
        ? "Оплата не завершена"
        : "Заказ не оплачен"
      : orderState(order);
  return `<a class="pstrip${ok ? " ok" : bad ? " bad" : ""}" href="/orders/${order.id}${ok || order.state === "unknown" ? "?return=payment" : ""}">${mark}<span class="rt"><b>${h(orderTitle(order))}</b><span>${text}</span></span>${icon("chevron", 18)}</a>`;
}
export function orderDate(order: OrderView) {
  const date = order.paidAt ?? order.placed;
  return date ? longDate(date) : "";
}
