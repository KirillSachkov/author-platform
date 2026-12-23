import {
  funnelOutcome,
  funnelRelayStarted,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../contracts/funnels.js";
export async function relayDelivery(
  delivery: FunnelDelivery,
  secret: string,
): Promise<{ outcome: Promise<FunnelOutcome> }> {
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
  } catch {
    // Telegram may already have received the message.
  } finally {
    clearTimeout(timeout);
  }
  return { outcome: Promise.resolve("unknown") };
}

export async function sendSupportTelegram(
  id: string,
  chat: string,
  text: string,
  student?: string,
  buttons: { label: string; url: string }[] = [],
) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret) return "rejected";
  const { outcome } = await relayDelivery(
    {
      id,
      chat,
      text,
      ...(student ? { student } : {}),
      ...(buttons.length ? { buttons } : {}),
    },
    secret,
  );
  return outcome;
}
