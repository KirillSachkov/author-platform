import { z } from "zod";
import { normalizedEmail } from "./identity.js";
import { telegramId } from "./telegram.js";

// Private offline exchange. Login records contain verified claims only.
// Source keys are opaque and live in separate namespaces.
const key = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9._:-]+$/);
const issuer = z.url({ protocol: /^https$/ }).max(512);
export const sourceDirectory = z
  .strictObject({
    issuer,
    oldBot: telegramId,
    newBot: z.union([telegramId, z.literal("controlled")]),
    accounts: z.array(
      z.strictObject({
        id: key,
        ref: key,
        state: z.enum(["active", "blocked", "service"]),
      }),
    ),
    logins: z.array(
      z.strictObject({
        account: key,
        issuer,
        subject: key,
        email: normalizedEmail.optional(),
        telegram: telegramId.optional(),
      }),
    ),
    links: z.array(
      z.strictObject({
        ref: key,
        identity: key,
        version: z.int().positive(),
        state: z.enum(["verified", "revoked"]),
      }),
    ),
    contacts: z.array(
      z.strictObject({
        identity: key,
        bot: telegramId,
        telegram: telegramId,
        delivery: z.enum(["allowed", "unreachable", "opted-out"]),
      }),
    ),
  })
  .refine((data) => data.oldBot !== data.newBot);
export type SourceDirectory = z.infer<typeof sourceDirectory>;

const instant = z.iso.datetime({ precision: 3 });
const entitlement = z
  .strictObject({
    id: key,
    account: key,
    kind: z.enum(["course", "material", "community"]),
    target: key,
    basis: z.enum(["purchase", "manual", "activation", "transfer"]),
    payment: key.optional(),
    startsAt: instant,
    expiresAt: instant.nullable(),
    revokedAt: instant.nullable(),
  })
  .refine(
    (row) =>
      (row.basis === "purchase") === (row.payment !== undefined) &&
      (!row.expiresAt || row.expiresAt > row.startsAt),
  );
const payment = z.strictObject({
  id: key,
  account: key,
  state: z.enum(["paid", "refunded", "pending", "declined"]),
});
function unique(rows: { id: string }[]) {
  return new Set(rows.map((r) => r.id)).size === rows.length;
}
export const sourceRights = z.strictObject({
  original: key,
  cutover: instant,
  rights: z.array(entitlement).refine(unique),
  payments: z.array(payment).refine(unique),
});
export type Entitlement = z.infer<typeof entitlement>;
