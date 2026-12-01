import { z } from "zod";
// Includes the largest offer even when its titles use JSON Unicode escapes.
export const offerBodyBytes = 96 * 1024;
import { clubId } from "./club-id.js";
const regularPart = z.strictObject({
  kind: z.enum(["course", "community"]),
  id: z.uuid().toLowerCase(),
  title: z.string().trim().min(1).max(200),
  days: z.int().positive().max(36500).nullable(),
});
export const part = z.discriminatedUnion("kind", [
  regularPart,
  regularPart.extend({
    kind: z.literal("club"),
    id: z.literal(clubId),
    days: z.null(),
    months: z.union([z.literal(1), z.literal(6), z.literal(12)]),
  }),
]);
export const offerInput = z.strictObject({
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
export type Part = z.infer<typeof part>;
export function monthlyClub(parts: Part[]) {
  return parts.some((p) => p.kind === "club" && p.months === 1);
}
export const methods = z.enum(["tbank", "test"]);
export type Method = z.infer<typeof methods>;
export const offer = offerInput.extend({
  id: z.uuid(),
  currency: z.literal("RUB"),
  methods: z.array(methods),
  singleCourse: z.literal(true).optional(),
  groupSupport: z.boolean().optional(),
  openCourse: z.uuid().optional(),
  nextDate: z.iso.date().optional(),
  clubExpiry: z.string().optional(),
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
export const orderView = offer.extend({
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

export const renewalConsent = z.strictObject({
  mode: z.literal("monthly-card"),
  amount: z.int().positive(),
  nextDate: z.iso.date(),
});
export type RenewalConsent = z.infer<typeof renewalConsent>;

export const subscriptionView = z
  .object({
    id: z.uuid(),
    state: z.enum([
      "pending",
      "binding_missing",
      "active",
      "cancelled",
      "declined",
      "prepaid",
      "refunded",
    ]),
    amount: z.int().positive(),
    reconciling: z.boolean(),
    next_due: z.iso.datetime().nullable(),
  })
  .nullable();
