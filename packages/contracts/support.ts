import { z } from "zod";
import { methods, purchaseQuote, part, cardBinding } from "./commerce.js";

// Read may observe Telegram membership for 12 seconds. A reminder then waits up to 38 seconds for delivery.
export function supportTimeout(action: string | undefined) {
  if (action === "read" || action === "student") return 20000;
  if (action === "remind") return 55000;
  if (action === "recover" || action === "refund") return 30000;
  return 5000;
}
export const supportPath = "/api/v1/support";
export const supportFilter = z.enum([
  "awaiting",
  "paid",
  "issued",
  "refunded",
  "receipt_missing",
]);
const reference = z.strictObject({ id: z.uuid(), title: z.string() });
const noticePreferences = z.strictObject({
  sales: z.boolean(),
  renewals: z.boolean(),
});
const outcome = z.enum([
  "pending",
  "delivered",
  "rejected",
  "unknown",
  "skipped",
]);
export const studentAccountId = z.string().min(1).max(256);
const subject = {
  id: z.uuid().optional(),
  accountId: studentAccountId.optional(),
};
const oneSubject = (s: {
  id?: string | undefined;
  accountId?: string | undefined;
}) => (s.id === undefined) !== (s.accountId === undefined);
export const studentDirectory = z.strictObject({
  students: z.array(
    z.strictObject({
      accountId: studentAccountId,
      email: z.email().nullable(),
      telegram: z
        .string()
        .regex(/^[1-9]\d{0,15}$/)
        .nullable(),
    }),
  ),
  nextCursor: studentAccountId.nullable(),
});
export type StudentDirectory = z.infer<typeof studentDirectory>;
export const student = z.strictObject({
  materials: z
    .array(reference.extend({ sources: z.array(z.string()) }))
    .optional(),
  progress: z
    .array(
      z.strictObject({
        material: z.uuid(),
        completed: z.boolean(),
        title: z.string(),
      }),
    )
    .optional(),
  subscriptions: z
    .array(
      z.strictObject({
        id: z.uuid(),
        state: z.string(),
        amount: z.int(),
        agreed: z.string(),
        nextDue: z.string().nullable(),
        stopped: z.string().nullable(),
      }),
    )
    .optional(),
  payments: z
    .array(
      z.strictObject({
        order: z.uuid(),
        amount: z.int(),
        at: z.string(),
        refund: z.string().nullable(),
      }),
    )
    .optional(),
  changes: z
    .array(
      z.strictObject({
        basis: z.uuid(),
        title: z.string(),
        at: z.string(),
        actor: z.string().nullable(),
        reason: z.string().nullable(),
        kind: z.string(),
        expires: z.string().nullable(),
      }),
    )
    .optional(),
  telegram: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .nullable(),
  email: z.email().nullable(),
  groups: z.array(
    z.strictObject({ id: z.uuid(), title: z.string(), state: z.string() }),
  ),
  history: z.array(
    z.strictObject({
      kind: z.string(),
      at: z.string(),
      state: z.string().optional(),
    }),
  ),
  purchases: z.array(reference),
  offers: z.array(reference.extend({ summary: z.string() })),
  bases: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      source: z
        .enum(["direct", "publication", "membership", "migration"])
        .optional(),
      manual: z.boolean(),
      offer: z.uuid().optional(),
      startsAt: z.string().optional(),
      reason: z.string().optional(),
      revoked: z.boolean(),
      rights: z.array(
        z.strictObject({
          label: z.string().optional(),
          kind: z.string(),
          target: z.uuid(),
          expires: z.string().nullable(),
          active: z.boolean(),
        }),
      ),
    }),
  ),
});
const grantInput = {
  basis: z.uuid().optional(),
  offer: z.uuid(),
  recipients: z.union([
    z.strictObject({ list: z.array(studentAccountId.trim()).min(1).max(50) }),
    z.strictObject({ file: z.string().min(1).max(13000) }),
    z.strictObject({
      query: z.string().trim().min(1).max(256),
      contact: z.enum(["any", "email", "telegram"]),
    }),
  ]),
  reason: z.string().trim().min(1).max(300),
  startsAt: z.iso.datetime(),
  days: z.int().min(1).max(36500).nullable(),
};
const grantPreview = z.strictObject({
  offer: z.uuid(),
  summary: z.string(),
  token: z.string(),
  title: z.string(),
  reason: z.string(),
  startsAt: z.string(),
  rows: z.array(
    z.strictObject({
      accountId: studentAccountId,
      email: z.string().nullable(),
      telegram: z.string().nullable(),
      viaClub: z.boolean(),
      previous: z.array(z.string().nullable()),
      scheduled: z.array(
        z.strictObject({
          startsAt: z.string(),
          expires: z.string().nullable(),
        }),
      ),
      nextDue: z.string().nullable(),
      expires: z.string().nullable(),
    }),
  ),
  conflicts: z.array(z.string()),
});
export const supportCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("applyGrant"),
    ...grantInput,
    token: z.string().length(64),
    idempotencyKey: z.uuid(),
  }),
  z.strictObject({ action: z.literal("previewGrant"), ...grantInput }),
  z.strictObject({
    action: z.literal("list"),
    query: z.string().trim().max(256).optional(),
    status: supportFilter.optional(),
    cursor: z.uuid().optional(),
  }),
  z.strictObject({
    action: z.literal("students"),
    query: z.string().trim().max(256).optional(),
    cursor: studentAccountId.optional(),
  }),
  z.strictObject({ action: z.literal("student"), accountId: studentAccountId }),
  z.strictObject({
    action: z.literal("preferences"),
    update: noticePreferences.optional(),
  }),
  z
    .strictObject({
      action: z.literal("grant"),
      ...subject,
      offer: z.uuid(),
      idempotencyKey: z.uuid(),
    })
    .refine(oneSubject),
  z
    .strictObject({
      action: z.literal("revoke"),
      ...subject,
      basis: z.uuid(),
    })
    .refine(oneSubject),
  z
    .strictObject({
      action: z.literal("remind"),
      ...subject,
      idempotencyKey: z.uuid(),
      group: z.uuid().optional(),
    })
    .refine(oneSubject),
  z.strictObject({
    action: z.literal("read"),
    id: z.uuid(),
    clubTerms: z.literal(true).optional(),
  }),
  z.strictObject({
    action: z.literal("refuseCharges"),
    id: z.uuid(),
    parent: z.uuid(),
    receivedByEmail: z.literal(true),
  }),
  z
    .strictObject({
      action: z.literal("verifyProdamus"),
      attempt: z.uuid(),
      amount: z.int().positive(),
      outcome: z.enum(["closed", "refunded"]),
      externalId: z
        .string()
        .regex(/^[1-9]\d{0,29}$/)
        .optional(),
      verified: z.literal(true),
    })
    .refine((c) => (c.outcome === "refunded") === !!c.externalId),
  z.strictObject({
    action: z.literal("refund"),
    connection: methods,
    external_id: z.string().min(1).max(256),
  }),
  z
    .strictObject({
      action: z.literal("recover"),
      ...subject,
      idempotencyKey: z.uuid(),
      email: z.email().max(254),
      independentlyVerified: z.literal(true),
    })
    .refine(oneSubject),
]);
export type SupportCommand = z.infer<typeof supportCommand>;
const summary = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  email: z.string().nullable(),
  amount: z.int(),
  currency: z.literal("RUB"),
  paid: z.boolean(),
  issued: z.boolean(),
  refunded: z.boolean(),
});
export const supportList = z.strictObject({
  orders: z.array(summary),
  nextCursor: z.uuid().nullable(),
});
export const supportDetail = z.strictObject({
  student: student.optional(),
  order: summary.extend({
    accountId: z.string(),
    parts: z.array(part).optional(),
  }),
  attempts: z.array(
    z.strictObject({
      id: z.uuid(),
      method: z.string(),
      createdAt: z.iso.datetime(),
      connection: methods,
      acceptance: purchaseQuote
        .extend({ acceptedAt: z.string(), parts: z.array(part) })
        .nullish(),
      binding: cardBinding.nullish(),
      externalId: z.string().nullable(),
      status: z.string(),
    }),
  ),
  payments: z.array(
    z.strictObject({
      connection: methods,
      externalId: z.string(),
      amount: z.int(),
      attemptId: z.uuid(),
      confirmedAt: z.iso.datetime(),
      refundStatus: z.string().nullable(),
    }),
  ),
  receipts: z.array(
    z.strictObject({
      connection: methods,
      externalId: z.string(),
      documentId: z.string().nullable(),
      kind: z.enum(["payment", "refund"]),
      status: z.enum(["pending", "issued", "unavailable", "unknown"]),
      url: z.string().nullable(),
    }),
  ),
});
export type SupportList = z.infer<typeof supportList>;
export type SupportDetail = z.infer<typeof supportDetail>;
export const supportResults = {
  previewGrant: grantPreview,
  applyGrant: z.strictObject({
    issued: z.array(
      z.strictObject({
        accountId: studentAccountId,
        basis: z.uuid(),
        expires: z.string().nullable(),
      }),
    ),
  }),
  student,
  students: studentDirectory,
  preferences: noticePreferences,
  grant: z.strictObject({ basis: z.uuid() }),
  revoke: z.strictObject({ basis: z.uuid() }),
  remind: z.strictObject({ state: outcome }),
  list: supportList,
  read: supportDetail,
  refuseCharges: z.strictObject({
    prohibited: z.literal(true),
    refusedAt: z.iso.datetime(),
    reconciling: z.boolean(),
  }),
  verifyProdamus: z.strictObject({ verified: z.literal(true) }),
  refund: z.strictObject({
    status: z.enum(["pending", "confirmed", "failed"]),
  }),
  recover: z.strictObject({ id: z.uuid(), state: z.enum(["pending", "done"]) }),
};
export type GrantPreview = z.infer<typeof grantPreview>;
