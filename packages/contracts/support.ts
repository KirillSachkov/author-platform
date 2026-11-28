import { z } from "zod";
import { methods } from "./commerce.js";

export const supportPath = "/api/v1/support";
export const supportFilter = z.enum([
  "awaiting",
  "paid",
  "issued",
  "refunded",
  "receipt_missing",
]);
export const supportCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    query: z.string().trim().max(256).optional(),
    status: supportFilter.optional(),
    cursor: z.uuid().optional(),
  }),
  z.strictObject({ action: z.literal("read"), id: z.uuid() }),
  z.strictObject({
    action: z.literal("refund"),
    connection: methods,
    external_id: z.string().min(1).max(256),
  }),
  z.strictObject({
    action: z.literal("recover"),
    id: z.uuid(),
    idempotencyKey: z.uuid(),
    email: z.email().max(254),
    independentlyVerified: z.literal(true),
  }),
]);
export type SupportCommand = z.infer<typeof supportCommand>;
const summary = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  email: z.string(),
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
  order: summary.extend({ accountId: z.string() }),
  attempts: z.array(
    z.strictObject({
      id: z.uuid(),
      method: z.string(),
      createdAt: z.iso.datetime(),
      connection: methods,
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
  list: supportList,
  read: supportDetail,
  refund: z.strictObject({
    status: z.enum(["pending", "confirmed", "failed"]),
  }),
  recover: z.strictObject({ id: z.uuid(), state: z.enum(["pending", "done"]) }),
};
