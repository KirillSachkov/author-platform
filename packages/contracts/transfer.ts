import { z } from "zod";
import { normalizedEmail } from "./identity.js";
import { formerSlug } from "./transfer-entry.js";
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
  rights: z
    .array(entitlement)
    .refine(unique)
    .refine((rows) => {
      const bundled = rows.filter((r) => r.payment);
      return (
        new Set(
          bundled.map((r) => JSON.stringify([r.payment, r.kind, r.target])),
        ).size === bundled.length
      );
    }),
  subscriptions: z.array(key).refine((ids) => new Set(ids).size === ids.length),
  payments: z.array(payment).refine(unique),
});
export type Entitlement = z.infer<typeof entitlement>;

const target = z.uuid().toLowerCase();
const mapping = { id: key, target };
const destination = z.strictObject({
  target,
  chat: z.string().regex(/^-[1-9]\d{0,15}$/),
});
function uniqueTargets<T extends { target: string }>(rows: T[]) {
  return new Set(rows.map((r) => r.target)).size === rows.length;
}
const destinations = z.strictObject({
  courses: z
    .array(z.strictObject({ ...mapping, materials: z.array(key) }))
    .refine(unique)
    .refine(uniqueTargets),
  materials: z
    .array(
      z.strictObject({
        ...mapping,
        slug: formerSlug,
        open: z.boolean(),
        version: z.int().positive(),
      }),
    )
    .refine(unique)
    .refine(uniqueTargets)
    .refine((rows) => new Set(rows.map((r) => r.slug)).size === rows.length),
  recordings: z
    .array(z.strictObject({ ...mapping, material: key }))
    .refine(unique)
    .refine(uniqueTargets),
  communities: z
    .array(destination.extend({ id: key }))
    .refine(unique)
    .refine(uniqueTargets),
  club: z
    .array(destination)
    .min(1)
    .refine(uniqueTargets)
    .refine((rows) => new Set(rows.map((r) => r.chat)).size === rows.length),
});
const progressSource = { account: key, target: key, at: instant };
const progress = z.discriminatedUnion("kind", [
  z.strictObject({
    ...progressSource,
    kind: z.literal("read"),
    completed: z.boolean(),
  }),
  z.strictObject({ ...progressSource, kind: z.literal("bookmark") }),
  z.strictObject({
    ...progressSource,
    kind: z.literal("position"),
    seconds: z.number().nonnegative(),
  }),
]);
export const transferSnapshot = z
  .strictObject({
    schema: z.literal(1),
    series: target,
    revision: z.int32().positive(),
    asOf: instant,
    directory: sourceDirectory,
    entitlements: sourceRights,
    destinations,
    progress: z
      .array(progress)
      .refine(
        (rows) =>
          new Set(
            rows.map((r) => JSON.stringify([r.account, r.kind, r.target])),
          ).size === rows.length,
      ),
  })
  .refine(
    (row) =>
      row.asOf >= row.entitlements.cutover &&
      row.progress.every((item) => item.at <= row.asOf),
  );
export type TransferSnapshot = z.infer<typeof transferSnapshot>;
export const transferCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["preview", "preview-rollback"]),
    snapshot: transferSnapshot,
  }),
  z.strictObject({
    action: z.enum(["apply", "undo"]),
    snapshot: transferSnapshot,
    confirmation: z.hash("sha256"),
  }),
]);
export type TransferCommand = z.infer<typeof transferCommand>;
