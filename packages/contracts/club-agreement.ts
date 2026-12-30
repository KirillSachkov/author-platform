import { z } from "zod";
import {
  type ClubMonths,
  clubMonths,
  discountFits,
  months,
  renewsAutomatically,
  renewalConsent,
  type Part,
  part,
} from "./commerce.js";

const required = (max = 4000) => z.string().max(max).regex(/\S/u);
const integer = z.int().positive().max(2147483647);
const plan = z
  .strictObject({ months: months.nullable(), recurring: z.boolean() })
  .refine((p) => !p.recurring || p.months !== null);
export const clubEdition = z
  .strictObject({
    edition: integer,
    acceptance: z.enum(["separate", "payment"]),
    // Every term once and renewed, and one payment for life.
    plans: z
      .array(plan)
      .min(1)
      .max(clubMonths.length * 2 + 1),
    offer: required(100000),
    renewal: required(30000).optional(),
    seller: required(),
    refund: required(30000),
    composition: required(),
    telegram: required(),
    limitations: required(),
    support: z.email().max(254),
  })
  .refine((d) => d.edition !== 1 || d.acceptance === "separate")
  .refine((d) => !!d.renewal || !d.plans.some((p) => p.recurring))
  .refine(
    (d) =>
      new Set(d.plans.map((p) => [p.months, p.recurring].join("/"))).size ===
      d.plans.length,
  );
export type ClubEdition = z.infer<typeof clubEdition>;
export type ClubPart = Extract<Part, { kind: "club" }>;

export function appliesTo(doc: ClubEdition, club: ClubPart) {
  return doc.plans.some(
    (p) =>
      p.months === club.months && p.recurring === renewsAutomatically(club),
  );
}
export function acceptanceFor(doc: ClubEdition, changingPrice = false) {
  if (changingPrice)
    return {
      action: "accept",
      statement: "Принимаю новый график и оферту клуба",
    } as const;
  return doc.acceptance === "payment"
    ? ({
        action: "pay",
        statement: "Оплачивая, принимаю оферту клуба",
      } as const)
    : ({ action: "accept", statement: "Принимаю оферту клуба" } as const);
}
export const clubAgreement = z.strictObject({
  id: z.uuid(),
  edition: integer,
  action: z.enum(["accept", "pay"]),
  amount: integer,
  digest: z.hash("sha256"),
});
export type ClubAgreement = z.infer<typeof clubAgreement>;

// A future price change is a deliberate action today. No payment takes
// place now, even when the offer allows acceptance by paying at checkout.
export const tariffAcceptance = z
  .strictObject({
    id: z.uuid(),
    offer: z.uuid(),
    due: z.iso.datetime(),
    clubAgreement,
    consent: renewalConsent,
  })
  .refine(
    ({ clubAgreement: proof, offer, consent, due }) =>
      proof.action === "accept" &&
      consent.mode === "recurring-card" &&
      consent.offer === offer &&
      consent.amount === proof.amount &&
      consent.nextDate === due.slice(0, 10),
  );
export type TariffAcceptance = z.infer<typeof tariffAcceptance>;
export function renewalSchedule(club: ClubPart, firstAmount: number) {
  const discount = club.discount;
  return {
    amount: discount?.periods === 1 ? discount.regularAmount : firstAmount,
    remaining: discount?.periods ? discount.periods - 1 : null,
  };
}
// Membership extends the preceding *actual* month end. Adding all months to
// the first date in a single step would revive a lost 29th, 30th or 31st.
export function advance(date: string, step: number, count: number) {
  const d = new Date(date + "T00:00:00Z");
  while (count > 0 && d.getUTCDate() > 28) {
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + step + 1, 0);
    if (day < d.getUTCDate()) d.setUTCDate(day);
    count--;
  }
  d.setUTCMonth(d.getUTCMonth() + count * step);
  return d.toISOString().slice(0, 10);
}
const calendar = z.strictObject({
  nextDate: z.iso.date(),
  nextAmount: integer,
  regularAmount: integer,
  periods: integer.nullable(),
  regularFrom: z.iso.date().nullable(),
});
export function renewalCalendar(
  club: ClubPart,
  amount: number,
  date: string | null,
  change = false,
) {
  if (!renewsAutomatically(club) || club.months === null) return null;
  // A legacy offer or an unusually long existing term can exceed the
  // calendar. Only a one-time plan may return null (no renewal).
  const parsed = z.iso.date().safeParse(date);
  if (
    !parsed.success ||
    !discountFits(club, new Date(parsed.data), change ? 0 : 1)
  )
    return;
  const nextDate = parsed.data;
  const { amount: nextAmount, remaining } = renewalSchedule(club, amount);
  return calendar.parse({
    nextDate,
    nextAmount: change ? amount : nextAmount,
    regularAmount: club.discount?.regularAmount ?? amount,
    periods: club.discount?.periods ?? null,
    regularFrom:
      remaining === null
        ? null
        : advance(nextDate, club.months, remaining + (change ? 1 : 0)),
  });
}

export const clubPresentation = z.strictObject({
  id: z.uuid(),
  digest: z.hash("sha256"),
  edition: integer,
  offer: z.uuid(),
  amount: integer,
  currency: z.literal("RUB"),
  title: required(200),
  parts: z.array(part).min(1).max(50),
  restoration: z.uuid().nullable(),
  change: z
    .strictObject({ parent: z.uuid(), due: z.iso.datetime() })
    .nullable(),
  expires: z.iso.datetime().nullable(),
  calendar: calendar.nullable(),
  reminder: z
    .strictObject({
      channel: z.enum(["email", "telegram"]),
      text: required(1000),
    })
    .nullable(),
  statement: required(100),
  permission: required(4000).nullable(),
  // The buyer has forbidden charges before. Agreeing below this notice allows them again,
  // for the new subscription alone.
  refusedAt: z.iso.datetime().optional(),
  document: clubEdition,
});
export type ClubPresentation = z.infer<typeof clubPresentation>;

export const clubEvidence = z.strictObject({
  presentation: clubPresentation,
  shownAt: z.iso.datetime(),
  actedAt: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(),
  action: clubAgreement.shape.action,
  consent: renewalConsent.nullable(),
});

export const shownPresentation = clubAgreement.pick({ id: true, digest: true });
export const presentationRequest = z.union([
  z.strictObject({ order: z.uuid() }),
  z.strictObject({ offer: z.uuid(), restore: z.uuid().optional() }),
  z.strictObject({ offer: z.uuid(), parent: z.uuid(), due: z.iso.datetime() }),
]);
export type PresentationRequest = z.infer<typeof presentationRequest>;

// The consent in the order it is read: what is allowed, when the next charge comes,
// and the limits that open beside it.
export function permissionParts(
  club: ClubPart,
  schedule: ClubPresentation["calendar"],
  // The exact moment of the next charge. The buyer reads its day in Moscow.
  due: string | null,
  change = false,
  last4?: string,
) {
  if (!schedule || !due || club.months === null) return null;
  const each = perPeriod[club.months];
  const day = (date: string) => membershipDate(date + due.slice(10));
  const allow = change
    ? "Разрешаю списывать"
    : "Разрешаю сохранить карту и списывать";
  const card = last4
    ? " с карты •••• " + last4
    : change
      ? " с сохранённой карты"
      : "";
  const first = day(schedule.nextDate);
  const sum = price(schedule.nextAmount);
  const regular = `${price(schedule.regularAmount)} ${each}`;
  const reduced = (schedule.periods ?? 0) - (change ? 0 : 1);
  return {
    main: club.discount
      ? `${allow} плату за подписку${card} ${cadence(club.months)}`
      : `${allow} ${sum} ${each} за подписку${card}`,
    next: !club.discount
      ? `Следующее списание – ${first}`
      : !schedule.regularFrom
        ? `Следующее списание – ${first}, ${sum}. Скидка действует до перерыва в подписке, обычная цена – ${regular}`
        : reduced < 1
          ? `С ${first} – ${regular}`
          : `${reduced === 1 ? `${first} – ${sum}` : `С ${first} – ${sum} ${each}`}, с ${day(schedule.regularFrom)} – ${regular}`,
    limits: `Согласие действует только для этой подписки и ${change ? "уже привязанной карты" : "карты, которой ты сейчас платишь. Автопродление включится, когда банк подтвердит карту"}. Отключить автопродление или отвязать карту можно в кабинете, в разделе «Подписка». Оплаченный срок сохранится.`,
  };
}
// The whole text goes into the record of what was shown.
export function renewalPermission(
  ...terms: Parameters<typeof permissionParts>
) {
  const parts = permissionParts(...terms);
  return parts && `${parts.main}. ${parts.next}. ${parts.limits}`;
}
const refusalMoment = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  dateStyle: "long",
  timeStyle: "short",
});
export function refusalDisclosure(refusedAt: string) {
  return `Карта отвязана ${refusalMoment.format(new Date(refusedAt))}, списания с неё запрещены. Новое согласие разрешит их только для этой подписки и карты, которой ты её оплатишь. Другие подписки не возобновятся.`;
}
export function reminderDisclosure(channel: "email" | "telegram") {
  return `Напомним за три дня до списания ${channel === "email" ? "на почту" : "в Telegram"} и в кабинете.`;
}

export function chargeReminder(amount: number, date: string) {
  return (
    "Продление клуба запланировано на " +
    membershipDate(date) +
    ". К списанию " +
    price(amount) +
    ". Отключить автопродление можно в кабинете."
  );
}

const membershipDay = new Intl.DateTimeFormat("ru", {
  timeZone: "Europe/Moscow",
  day: "numeric",
  month: "long",
  year: "numeric",
});
export function membershipDate(instant: string) {
  return membershipDay.format(new Date(instant)).replace(/\s*г\.$/, "");
}
// A forecast can move within the day only if both the day shown to the buyer
// (Moscow) and the charge date of the recorded mandate (UTC) stay the same.
export function sameTermDates(a?: string | null, b?: string | null) {
  if (a == null || b == null) return a == null && b == null;
  return (
    a.slice(0, 10) === b.slice(0, 10) && membershipDate(a) === membershipDate(b)
  );
}
export function price(amount: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);
}
/** The same period after a sum: «10 ₽ в месяц». */
export const perPeriod = {
  1: "в месяц",
  3: "каждые 3 месяца",
  6: "каждые 6 месяцев",
  12: "в год",
} satisfies Record<ClubMonths, string>;
export function cadence(months: ClubMonths) {
  return {
    1: "каждый месяц",
    3: "каждые 3 месяца",
    6: "каждые 6 месяцев",
    12: "каждый год",
  }[months];
}
