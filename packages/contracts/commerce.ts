import { freeClub } from "./free-club.js";
import { z } from "zod";
import { enrollmentView } from "./club-enrollment.js";
// Includes the largest offer even when its titles use JSON Unicode escapes.
export const offerBodyBytes = 96 * 1024;
export function commerceBodyBytes(route: string) {
  if (route.split("/").at(-1) === "club-terms") return 1152 * 1024;
  if (route.split("/").at(-1) === "club-windows") return 256 * 1024;
  if (route.endsWith("/purchase-terms")) return 640 * 1024;
  // The parts of an offer with the full text of its terms.
  if (route.split("/").at(-1) === "personal-links")
    return offerBodyBytes + 640 * 1024;
  return route.split("/").at(-1) === "offers" ? offerBodyBytes : 32768;
}
import { clubId } from "./club-id.js";
export const regularPart = z.strictObject({
  kind: z.enum(["course", "community"]),
  id: z.uuid(),
  title: z.string().trim().min(1).max(200),
  days: z.int().positive().max(36500).nullable(),
});
const discount = z.strictObject({
  regularAmount: z.int().positive().max(2147483647),
  periods: z.int().positive().max(2147483647).nullable(),
});
/** A discounted price is below the one that follows it. */
export const isDiscount = (
  amount: number,
  { regularAmount }: Pick<z.infer<typeof discount>, "regularAmount">,
) => regularAmount > amount;
/** The terms the club is sold for, in months. Every one has its own switch in `clubSales`, its
 *  name in the interface and its place in an edition of the conditions. */
export const clubMonths = [1, 3, 6, 12] as const;
export type ClubMonths = (typeof clubMonths)[number];
export const months = z.literal(clubMonths);
export const part = z.discriminatedUnion("kind", [
  regularPart,
  regularPart
    .extend({
      kind: z.literal("club"),
      id: z.literal(clubId),
      days: z.null(),
      recurring: z.boolean().optional(),
      discount: discount.optional(),
      months: months.nullable(),
    })
    .refine((c) => c.months !== null || !c.recurring),
]);
const offerSnapshot = z.strictObject({
  title: z.string().trim().min(1).max(200),
  amount: z.int().positive().max(2147483647),
  parts: z
    .array(part)
    .min(1)
    .max(50)
    .refine(
      (parts) => new Set(parts.map((p) => p.kind + p.id)).size === parts.length,
    )
    .refine(
      (parts) =>
        !parts.some((p) => p.kind === "club") ||
        parts.every((p) => p.kind !== "course" && p.days === null),
    ),
});
// A finite discount needs a representable transition date (YYYY-MM-DD).
// The first purchase counts as a period. A proposed change starts on its due date.
export function discountFits(
  club: Extract<Part, { kind: "club" }>,
  start: Date,
  paidPeriods = 0,
) {
  if (!club.months || !club.discount?.periods || !renewsAutomatically(club))
    return true;
  const months = club.months * (club.discount.periods - paidPeriods);
  return (
    start.getUTCFullYear() * 12 + start.getUTCMonth() + months < 10000 * 12
  );
}
// Read historical snapshots as recorded. For new offers a UUID denotes one target
// regardless of its textual spelling.
export const offerInput = offerSnapshot
  .extend({
    parts: z
      .array(z.union([regularPart.partial({ days: true }), part]))
      .max(50)
      .transform((items) => {
        const parts = items.map((item) =>
          item.kind === "community"
            ? { ...item, id: item.id.toLowerCase() }
            : item,
        );
        const courses = parts.filter((p) => p.kind === "course");
        if (courses.length !== 1) return parts;
        const days = courses[0]?.days ?? null;
        return parts.map((p) => ({ days, ...p }));
      })
      .pipe(offerSnapshot.shape.parts)
      .refine(
        (parts) =>
          new Set(parts.map((p) => p.kind + p.id.toLowerCase())).size ===
          parts.length,
      ),
  })
  .refine(({ amount, parts }) =>
    parts.every(
      (p) =>
        p.kind !== "club" ||
        !p.discount ||
        (isDiscount(amount, p.discount) &&
          (recurringClub(parts) || p.discount.periods === 1) &&
          discountFits(p, new Date())),
    ),
  );
export const clubSales = z.strictObject({
  revision: z.int().nonnegative().max(2147483646),
  month: z.boolean(),
  halfYear: z.boolean(),
  year: z.boolean(),
  lifetime: z.boolean(),
  /** Three months. Absent for a client that does not know the term, and a command without it
   *  leaves the switch as it is. */
  quarter: z
    .boolean()
    .optional()
    .describe("Три месяца. Без поля переключатель не меняется"),
});
export type ClubSales = z.infer<typeof clubSales>;
export const tariffCommand = z
  .strictObject({
    id: z.uuid().toLowerCase(),
    months: months.nullable(),
    amount: offerSnapshot.shape.amount,
    recurring: z.boolean(),
    discount: discount.optional(),
    notify: z.boolean(),
    withPrepayment: z.literal(true).optional(),
  })
  .refine((t) => !(t.notify || t.withPrepayment) || t.recurring)
  .refine(
    (t) =>
      t.months !== null ||
      (!t.recurring && (!t.discount || t.discount.periods === 1)),
  );
export type Part = z.infer<typeof part>;
export function renewsAutomatically(
  plan: Pick<Extract<Part, { kind: "club" }>, "months" | "recurring">,
) {
  return plan.months !== null && (plan.recurring ?? plan.months === 1);
}
export function recurringClub(parts: Part[]) {
  return parts.some((p) => p.kind === "club" && renewsAutomatically(p));
}
export const methods = z.enum(["tbank", "prodamus", "test"]);
export type Method = z.infer<typeof methods>;
// Approved copy and amounts are supplied per offer. The platform never divides a price.
export const purchaseTerms = z.strictObject({
  url: z.url({ protocol: /^https$/ }).max(2048),
  text: z.string().max(100000).regex(/\S/u),
  label: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(1).max(4000),
  baseAmount: z.int().positive(),
  materialsAmount: z.int().nonnegative(),
  supportAmount: z.int().nonnegative(),
});
/** What in the terms contradicts the price: the shares do not make it up, or it was lower before
 *  the discount. */
export function termsMismatch(
  amount: number,
  terms: Pick<
    z.infer<typeof purchaseTerms>,
    "baseAmount" | "materialsAmount" | "supportAmount"
  >,
) {
  const { baseAmount, materialsAmount, supportAmount } = terms;
  if (materialsAmount < 0 || materialsAmount + supportAmount !== amount)
    return "shares";
  return baseAmount < amount ? "base" : undefined;
}
export const purchaseQuote = purchaseTerms.extend({
  edition: z.int().positive().max(2147483647),
  digest: z.hash("sha256"),
  token: z.hash("sha256"),
});
export type PurchaseQuote = z.infer<typeof purchaseQuote>;
/** Clients decode the terms strictly, so each one says which it can read: 1 – a month, six and
 *  twelve, 2 – for life as well, 3 – three months and their switch. */
export const clubPlansHeader = "X-Club-Plans";
const clubPlans: Record<ClubMonths, number> = { 1: 1, 3: 3, 6: 1, 12: 1 };
export const clubPlansFor = (months: ClubMonths | null) =>
  months === null ? 2 : clubPlans[months];
export const currentClubPlans = Math.max(
  ...[...clubMonths, null].map(clubPlansFor),
);
/** `least` is what a client that says nothing can read: those of agents and of personal links
 *  came after the term for life. */
export function clubPlansKnown(least: number, ...said: (string | null)[]) {
  return Math.max(
    least,
    ...said.map((s) => (/^\d{1,4}$/.test(s ?? "") ? Number(s) : 1)),
  );
}
export const extendedClubPlans = {
  [clubPlansHeader]: String(currentClubPlans),
  "X-Club-Agreements": "1",
  "X-Club-Notices": "1",
} as const;
export const restoration = z.strictObject({
  parent: z.uuid(),
  until: z.iso.datetime(),
});
export const restorationView = restoration
  .extend({ offer: z.uuid(), amount: z.int().positive() })
  .nullable();
export const offer = offerSnapshot.extend({
  restoration: restoration.optional(),
  id: z.uuid(),
  currency: z.literal("RUB"),
  methods: z.array(methods),
  enrollment: enrollmentView.optional(),
  purchaseQuote: purchaseQuote.optional(),
  singleCourse: z.literal(true).optional(),
  groupSupport: z.boolean().optional(),
  lifetimePurchase: z.literal(true).optional(),
  openCourse: z.uuid().optional(),
  existingCourses: z
    .array(
      z.strictObject({
        id: z.uuid(),
        basis: z.enum(["lifetime", "direct", "club"]),
      }),
    )
    .optional(),
  nextDate: z.iso.date().optional(),
  nextAmount: z.int().positive().optional(),
  clubExpiry: z.string().optional(),
  paymentOrder: z.uuid().optional(),
  renewalBlocked: z
    .enum(["active", "pending", "binding_missing", "reconciling", "lifetime"])
    .optional(),
});
export const paymentStatus = z.strictObject({
  state: z.enum([
    "awaiting",
    "unknown",
    "failed",
    "paid",
    "issued",
    "refunded",
  ]),
});
export const cardBinding = z.strictObject({
  parent: z.uuid(),
  prohibited: z.boolean(),
  last4: z
    .string()
    .regex(/^[0-9]{4}$/)
    .nullable(),
});
export const clubControls = z.strictObject({
  bindings: z.array(cardBinding),
});
export const linkState = z.enum([
  "open",
  "busy",
  "used",
  "expired",
  "disabled",
]);
/** What a personal link answers to this person. `order` is their own one that took a place.
 *  A link for one recipient asks a guest to sign in and answers the others other_account. */
export const linkStatus = z.strictObject({
  state: z.enum([...linkState.options, "sign_in", "other_account"]),
  order: z.uuid().optional(),
});
export type LinkStatus = z.infer<typeof linkStatus>;
export const orderView = offer.extend({
  // Only on an unpaid order for the club, for a client that asks for the enrollment.
  freeClub: freeClub.optional(),
  // Only while the personal link of an unpaid order takes no payment.
  link: linkStatus.optional(),
  clubControls: clubControls.optional(),
  saleClosed: z.literal(true).optional(),
  editLocked: z.literal(true).optional(),
  // The method whose bank form for this order can still be returned to.
  formOpen: methods.optional(),
  // How a club order goes on through that form: "once" starts no automatic charges,
  // "stale" waits until the bank closes a form whose terms are no longer valid.
  formState: z.enum(["agreed", "once", "stale"]).optional(),
  // The last form was closed by its time, not by a declined card.
  expired: z.literal(true).optional(),
  // How the last form ended without a purchase: the buyer had it closed, or the bank returned
  // the money of a card that went through at that very moment. A link for a foreign card may also
  // have run out with no word about a payment, or never have been received.
  formEnd: z.enum(["closed", "returned", "lapsed", "unsent"]).optional(),
  // The open form can be closed at the bank, and the order can then be paid by new terms.
  closable: z.literal(true).optional(),
  acceptedTerms: z
    .array(purchaseQuote.extend({ acceptedAt: z.string() }))
    .optional(),
  club: z.boolean().optional(),
  automatic: z.boolean().optional(),
  paid: z.boolean(),
  issued: z.boolean(),
  payments: z.int(),
  receipt: z.enum(["pending", "issued", "unavailable"]).nullish(),
  state: paymentStatus.shape.state,
  offer: z.uuid().optional(),
  // When the order was placed and, once confirmed, paid.
  placed: z.iso.datetime().optional(),
  paidAt: z.iso.datetime().nullish(),
});
export type OrderView = z.infer<typeof orderView>;

const billingDate = z.strictObject({
  amount: z.int().positive(),
  nextDate: z.iso.date(),
});
export const renewalConsent = z.discriminatedUnion("mode", [
  billingDate.extend({ mode: z.literal("monthly-card") }),
  billingDate.extend({ mode: z.literal("recurring-card"), offer: z.uuid() }),
]);
export type RenewalConsent = z.infer<typeof renewalConsent>;

export const subscriptionView = z
  .object({
    resume: z
      .strictObject({
        permission: z.string(),
        next: z.string(),
        limits: z.string(),
        reminder: z.string(),
        edition: z.int().positive(),
        digest: z.hash("sha256"),
      })
      .optional(),
    id: z.uuid(),
    state: z.enum([
      "pending",
      "binding_missing",
      "issuing",
      "active",
      "cancelled",
      "declined",
      "prepaid",
      "refunded",
    ]),
    amount: z.int().positive(),
    months: months.optional(),
    proposal: tariffCommand.nullish(),
    notice: z
      .strictObject({
        channel: z.enum(["email", "telegram", "cabinet"]),
        outcome: z.enum(["delivered", "rejected", "unknown"]),
        message: z.string().min(1).max(1000),
      })
      .nullish(),
    prohibited: z.boolean().optional(),
    last4: z
      .string()
      .regex(/^[0-9]{4}$/)
      .nullish(),
    regular_amount: z.int().positive().nullish(),
    discounted_remaining: z.int().nonnegative().nullish(),
    foreignOrder: z.uuid().nullish(),
    reconciling: z.boolean(),
    // The renewal never began: its agreed date had passed before the payment. Only of a paid one.
    dateMoved: z.literal(true).optional(),
    next_due: z.iso.datetime().nullable(),
  })
  .nullable();

export const courseSales = z.array(
  z.strictObject({
    course: z.uuid(),
    title: z.string(),
    selling: z.boolean(),
    offers: z.array(
      z.strictObject({
        id: z.uuid(),
        title: z.string(),
        amount: z.int().positive(),
        // null means this offer is not eligible for a lifetime purchase.
        members: z.boolean().nullable(),
      }),
    ),
  }),
);

export const editionInput = z.strictObject({
  edition: z.int().positive().max(2147483647),
  terms: purchaseTerms,
});
export const memberSale = z.strictObject({
  offer: z.uuid(),
  members: z.boolean(),
});
export const courseSale = z.strictObject({
  course: z.uuid(),
  selling: z.boolean(),
});

export const payment = z.object({
  order_id: z.uuid(),
  connection: methods,
  external_id: z.string(),
  amount: z.int(),
  confirmed_at: z.string(),
});
