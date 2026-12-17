import { z } from "zod";

// HTTP v1. Both the API and its browser-facing proxy validate this contract.
export const normalizedEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email());
export const requestCode = z.strictObject({ email: normalizedEmail });
export const signIn = requestCode.extend({ code: z.string().regex(/^\d{6}$/) });
export const signOut = z.strictObject({});
export const authSuccess = z.strictObject({ ok: z.literal(true) });
const accountFields = z.strictObject({
  accountId: z.string().min(1),
  email: z.email().nullable(),
  role: z.enum(["buyer", "author"]),
});
export const accountView = accountFields.refine(
  (account) => account.role === "buyer" || account.email !== null,
);
export const authorView = accountFields.extend({
  role: z.literal("author"),
  email: z.email(),
});
export type AccountView = z.infer<typeof accountView>;
