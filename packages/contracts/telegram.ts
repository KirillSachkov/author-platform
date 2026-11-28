import { z } from "zod";
import { normalizedEmail } from "./identity.js";

export const telegramBegin = z.discriminatedUnion("purpose", [
  z.strictObject({ purpose: z.literal("link") }),
  z.strictObject({ purpose: z.literal("login"), email: normalizedEmail }),
]);
export const telegramProof = z.strictObject({
  attemptId: z.uuid(),
  browserSecret: z.string().regex(/^[\w-]{43}$/),
});
export const telegramBeginResult = telegramProof.extend({ botUrl: z.url() });
export const telegramStatusResult = z.strictObject({
  state: z.enum([
    "pending",
    "approved",
    "cancelled",
    "expired",
    "conflict",
    "consumed",
  ]),
  telegramId: z.string().nullable(),
});

const updateFields = {
  updateId: z.number().int().nonnegative(),
  telegramId: z.string().regex(/^[1-9]\d{0,15}$/),
};
export const telegramEvent = z.discriminatedUnion("action", [
  z.strictObject({ ...updateFields, action: z.literal("material") }),
  z.strictObject({
    ...updateFields,
    action: z.literal("start"),
    token: z.string().regex(/^[\w-]{32}$/),
  }),
  z.strictObject({
    ...updateFields,
    action: z.enum(["approve", "deny"]),
    attemptId: z.uuid(),
  }),
]);
export type TelegramEvent = z.infer<typeof telegramEvent>;
export const botReply = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("material") }),
  z.strictObject({
    kind: z.literal("prompt"),
    purpose: z.enum(["login", "link"]),
    attemptId: z.uuid(),
  }),
  z.strictObject({ kind: z.literal("message"), text: z.string() }),
]);
export type BotReply = z.infer<typeof botReply>;

export const telegramAcknowledgement = z.strictObject({
  updateId: updateFields.updateId,
});
