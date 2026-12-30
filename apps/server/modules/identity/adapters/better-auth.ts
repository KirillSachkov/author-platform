import { kyselyAdapter } from "@better-auth/kysely-adapter";
import { CompiledQuery, type Transaction } from "kysely";
import { createAuthEndpoint } from "@better-auth/core/api";
import { setSessionCookie } from "better-auth/cookies";
import { runWithAdapter, runWithTransaction } from "@better-auth/core/context";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { codeLifetimeMinutes, deliverCode } from "./mail.js";
import { z } from "zod";
import { database, emailLock, identityConnection } from "./database.js";

function configureAuth() {
  const secret = z.string().min(32).parse(process.env.BETTER_AUTH_SECRET);
  const publicOrigin =
    process.env.RECOVERY_PUBLIC_ORIGIN || process.env.BETTER_AUTH_URL || "";
  return betterAuth({
    database,
    secret,
    advanced: {
      // The library marks the cookie by its own address, which stays internal behind the
      // proxy. The name stays the same: a new one would sign everybody out. A stand is
      // opened over plain HTTP even when its bot has an HTTPS address.
      defaultCookieAttributes: {
        secure:
          publicOrigin.startsWith("https:") && !process.env.STAND_ROLE_KEY,
      },
      // Browsers share cookies across ports of the same host.
      ...(process.env.STAND_ROLE_KEY && !process.env.SCENARIO_CHILD
        ? { cookiePrefix: process.env.STAND_PROJECT }
        : {}),
    },
    telemetry: { enabled: false },
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost",
    session: {
      expiresIn: 7 * 24 * 60 * 60,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
      additionalFields: {
        telegramAttempt: { type: "string", required: false, input: false },
      },
    },
    plugins: [
      {
        id: "verified-session",
        endpoints: {
          issueVerifiedSession: createAuthEndpoint.serverOnly(
            {
              method: "POST",
              body: z.strictObject({
                accountId: z.string(),
                telegramAttempt: z.uuid().optional(),
              }),
            },
            async (ctx) => {
              const user = await ctx.context.internalAdapter.findUserById(
                ctx.body.accountId,
              );
              // Called only after a locked Telegram proof or a verified local role.
              if (!user || (!user.emailVerified && user.email !== null))
                throw ctx.error("FORBIDDEN");
              const session = await ctx.context.internalAdapter.createSession(
                user.id,
                false,
                { telegramAttempt: ctx.body.telegramAttempt },
              );
              await setSessionCookie(ctx, { user, session });
              return ctx.json({ ok: true });
            },
          ),
        },
      },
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

async function withAuthTransaction<T>(
  transaction: Transaction<unknown>,
  operation: (identity: ReturnType<typeof auth>) => Promise<T>,
): Promise<T> {
  const identity = auth();
  const adapter = kyselyAdapter(transaction, {
    type: "postgres",
    transaction: false,
  })(identity.options);
  return runWithAdapter(adapter, () => operation(identity));
}

export function signInWithEmail(email: string, code: string) {
  return identityConnection.transaction().execute(async (db) => {
    // An email login in flight either finishes before recovery revokes its
    // session or reads the updated email-to-account mapping after recovery.
    await db.executeQuery(CompiledQuery.raw(emailLock, [email]));
    return withAuthTransaction(db, (identity) =>
      identity.api.signInEmailOTP({
        body: { email, otp: code },
        asResponse: true,
      }),
    );
  });
}

export function issueVerifiedSession(
  accountId: string,
  transaction: Transaction<unknown>,
  telegramAttempt?: string,
) {
  return withAuthTransaction(transaction, (identity) =>
    identity.api.issueVerifiedSession({
      body: { accountId, telegramAttempt },
      asResponse: true,
    }),
  );
}
