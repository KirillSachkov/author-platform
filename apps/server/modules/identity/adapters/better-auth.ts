import { runWithTransaction } from "@better-auth/core/context";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { codeLifetimeMinutes, deliverCode } from "./mail.js";
import { z } from "zod";
import { database } from "./database.js";

function configureAuth() {
  const secret = z.string().min(32).parse(process.env.BETTER_AUTH_SECRET);
  return betterAuth({
    database,
    secret,
    telemetry: { enabled: false },
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost",
    session: {
      expiresIn: 7 * 24 * 60 * 60,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },
    plugins: [
      emailOTP({
        storeOTP: "hashed",
        expiresIn: codeLifetimeMinutes * 60,
        allowedAttempts: 3,
        sendVerificationOTP: deliverCode,
      }),
    ],
  });
}
let instance: ReturnType<typeof configureAuth> | undefined;
export function auth() {
  return (instance ??= configureAuth());
}

export async function issueAndDeliverCode(email: string) {
  const identity = auth();
  const { adapter } = await identity.$context;
  // Roll back the replacement if SMTP rejects it; the last delivered code is
  // still usable. The per-address reservation bounds concurrent deliveries.
  await runWithTransaction(adapter, async () => {
    const otp = await identity.api.createVerificationOTP({
      body: { email, type: "sign-in" },
    });
    await deliverCode({ email, otp });
  });
}
