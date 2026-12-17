import { z } from "zod";
import { telegramProof } from "./telegram.js";
import { normalizedEmail } from "./identity.js";
export const contactBegin = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("email"),
    current: z.enum(["email", "telegram"]),
    email: normalizedEmail,
  }),
  z.strictObject({
    kind: z.literal("telegram"),
    current: z.literal("email"),
    fromLink: telegramProof.optional(),
  }),
  z.strictObject({
    kind: z.literal("unlink"),
    current: z.literal("email"),
  }),
]);
export type ContactBegin = z.infer<typeof contactBegin>;
export const contactId = z.strictObject({ id: z.uuid() });
export const mergeConsent = contactId.extend({
  confirmation: z.uuid(),
  agree: z.literal(true),
});
export const contactProof = contactId.extend({
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
