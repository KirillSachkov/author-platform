import { z } from "zod";
import { normalizedEmail } from "./identity.js";

// The step of an invitation or a letter. The site answers the query to a reader without
// the cabinet, the fragment starts the linking.
export const connectTelegramRoute =
  "/account?connect=telegram#connect-telegram";
/** The public address of the bot. A stand without a real bot shows one that opens nothing. */
export function telegramBotUrl(start: string) {
  const name = process.env.TELEGRAM_BOT_USERNAME;
  const url = new URL(
    name
      ? "https://t.me/" + encodeURIComponent(name)
      : "https://telegram.invalid/author_platform_bot",
  );
  url.searchParams.set("start", start);
  return url.href;
}
export const telegramBegin = z.discriminatedUnion("purpose", [
  z.strictObject({ purpose: z.literal("link") }),
  z.strictObject({
    purpose: z.literal("login"),
    email: normalizedEmail.optional(),
  }),
]);
export const telegramProof = z.strictObject({
  attemptId: z.uuid(),
  browserSecret: z.string().regex(/^[\w-]{43}$/),
});
export type TelegramProof = z.infer<typeof telegramProof>;
export const telegramId = z.string().regex(/^[1-9]\d{0,15}$/);
const loginName = z.string().min(1).max(128);
export const telegramLinkResult = z.strictObject({
  telegramId: telegramId.nullable(),
});
export const telegramProfileResult = telegramLinkResult.extend({
  // Only for a Telegram session. Null means the sender had no usable name.
  loginName: loginName.nullable().optional(),
});
// Neither the site nor the bot shows this number. It stays for clients of the API.
export const confirmationCode = (id: string) => id.slice(0, 8);
export const telegramBeginResult = telegramProof.extend({
  botUrl: z.url(),
  confirmationCode: z.string().regex(/^[a-f0-9]{8}$/),
});
export const telegramStatusResult = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("approved"), telegramId }),
  z.strictObject({
    state: z.enum(["pending", "cancelled", "expired", "conflict", "consumed"]),
    telegramId: z.null(),
  }),
]);
const updateFields = {
  updateId: z.number().int().nonnegative(),
  telegramId,
};
// Positive Unix seconds with a four-digit year in the event feed.
export const telegramMessageDate = z.int().min(1).max(253_402_300_799);
export const telegramEvent = z.discriminatedUnion("action", [
  z.strictObject({
    ...updateFields,
    action: z.literal("material"),
    messageDate: telegramMessageDate.optional(),
  }),
  z.strictObject({
    ...updateFields,
    action: z.literal("start"),
    token: z.string().regex(/^[\w-]{32}$/),
  }),
  z.strictObject({
    ...updateFields,
    // Revoke closes the access that this sender approved for somebody else.
    action: z.enum(["approve", "deny", "revoke"]),
    loginName: loginName.optional(),
    attemptId: z.uuid(),
  }),
]);
export type TelegramEvent = z.infer<typeof telegramEvent>;
const device = z.string().min(1).max(60).optional();
export const botReply = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("material") }),
  z.strictObject({
    kind: z.literal("prompt"),
    purpose: z.enum(["login", "link", "change-current", "change-next"]),
    attemptId: z.uuid(),
    device,
  }),
  z.strictObject({
    kind: z.literal("message"),
    text: z.string(),
    device,
    // Offer to take this approval back.
    revoke: z.uuid().optional(),
  }),
]);
export type BotReply = z.infer<typeof botReply>;

export const telegramAcknowledgement = z.strictObject({
  updateId: updateFields.updateId,
  outcome: z.enum(["delivered", "rejected"]),
});

export const sampleFile = {
  title: "Пробный урок",
  content: "Пробный урок\nЗапиши, что хочешь освоить, и выбери первый шаг.\n",
};
