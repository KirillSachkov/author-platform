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
