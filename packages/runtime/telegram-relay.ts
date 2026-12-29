import { randomUUID } from "node:crypto";
import type { BotMessage } from "../contracts/telegram-format.js";
import {
  funnelOutcome,
  funnelRelayStarted,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../contracts/funnels.js";
// The connection was never made, so nobody has read the message.
const unreachable = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);
const neverConnected = (error: unknown) =>
  error instanceof Error &&
  unreachable.has(
    String((error.cause as { code?: unknown } | undefined)?.code),
  );
/** `unsent`: the message certainly did not reach Telegram and may be sent again. */
export async function relayDelivery(
  delivery: FunnelDelivery,
  secret: string,
): Promise<{ outcome: Promise<FunnelOutcome>; unsent?: true }> {
  const admission = new AbortController();
  const timeout = setTimeout(() => admission.abort(), 3000).unref();
  try {
    const response = await fetch("http://telegram:8081/funnel-delivery", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + secret,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ delivery, startBefore: Date.now() + 2000 }),
      signal: AbortSignal.any([admission.signal, AbortSignal.timeout(38000)]),
      redirect: "error",
    });
    const dispatch = response.headers.get(funnelRelayStarted);
    if (response.status === 503 && dispatch === "rejected")
      return { outcome: Promise.resolve("rejected") };
    if (response.ok && dispatch === "started")
      return {
        outcome: response
          .json()
          .then((value: unknown) => funnelOutcome.parse(value))
          .catch(() => "unknown"),
      };
    await response.body?.cancel();
    // The bot answers before it calls Telegram, so without that mark it has not called.
    if (!dispatch) return { outcome: Promise.resolve("unknown"), unsent: true };
  } catch (error) {
    if (neverConnected(error))
      return { outcome: Promise.resolve("unknown"), unsent: true };
    // Telegram may already have received the message.
  } finally {
    clearTimeout(timeout);
  }
  return { outcome: Promise.resolve("unknown") };
}

/** Null: this process has no bot to send through. */
export async function relayMessage(
  chat: string,
  { buttons, ...message }: BotMessage,
  { id = randomUUID(), student }: { id?: string; student?: string } = {},
) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret) return null;
  return relayDelivery(
    {
      id,
      chat,
      ...message,
      ...(buttons.length ? { buttons } : {}),
      ...(student ? { student } : {}),
    },
    secret,
  );
}

export async function sendSupportTelegram(
  id: string,
  chat: string,
  message: BotMessage,
  student?: string,
) {
  const sent = await relayMessage(chat, message, {
    id,
    ...(student ? { student } : {}),
  });
  return sent ? sent.outcome : "rejected";
}
