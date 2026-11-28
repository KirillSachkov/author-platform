import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { serveReadiness } from "../../packages/runtime/readiness.js";
import {
  processUpdate,
  delivery,
  claimFunnel,
  dispatchFunnel,
  acknowledgeFunnel,
  funnelMessage,
} from "./delivery.js";

import { serveTelegramOperations } from "./operations.js";
import type { FunnelDelivery } from "../../packages/contracts/funnels.js";
import {
  approvalTimeoutMs,
  communitySettings,
  joinRequest,
  membershipUpdate,
} from "../../packages/contracts/community.js";
const config = z.object({
  communities: communitySettings.optional(),
  bot_token: z.string().regex(/^\d+:[\w-]+$/),
  bot_id: z.coerce.string().regex(/^\d+$/),
  bot_username: z.string().regex(/^[\w]+$/),
});
const result = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().optional(),
  description: z.string().optional(),
});
const sentMessage = z.object({ message_id: z.number().int().nonnegative() });
const incoming = z
  .object({
    update_id: z.number().int(),
    callback_query: z.object({ id: z.string() }).passthrough().optional(),
  })
  .passthrough();
const rejected = Symbol("rejected");
async function run(file: string) {
  const bot = config.parse(JSON.parse(await readFile(file, "utf8")));
  async function call(method: string, body: string | FormData) {
    const response = await fetch(
      "https://api.telegram.org/bot" + bot.bot_token + "/" + method,
      {
        method: "POST",
        body,
        ...(typeof body === "string"
          ? { headers: { "Content-Type": "application/json" } }
          : {}),
        signal: AbortSignal.timeout(
          method === "approveChatJoinRequest" ? approvalTimeoutMs : 35000,
        ),
        redirect: "error",
      },
    );
    const reply = result.parse(await response.json());
    if (!reply.ok) {
      if (
        (method === "declineChatJoinRequest" ||
          method === "approveChatJoinRequest") &&
        reply.error_code === 400 &&
        reply.description?.includes("HIDE_REQUESTER_MISSING")
      )
        return false;
      if (
        (method === "answerCallbackQuery" && reply.error_code === 400) ||
        (method.startsWith("send") && reply.error_code === 403)
      )
        return rejected;
      throw new Error("Telegram request unsuccessful");
    }
    if (method === "sendMessage" || method === "sendDocument")
      return sentMessage.parse(reply.result);
    return reply.result;
  }
  const me = z
    .object({ id: z.number(), username: z.string() })
    .parse(await call("getMe", "{}"));
  if (
    String(me.id) !== bot.bot_id ||
    me.username !== bot.bot_username ||
    process.env.TELEGRAM_BOT_ID !== bot.bot_id
  )
    throw new Error("Bot identity mismatch");
  let offset: number | undefined;
  const chats = new Set(bot.communities?.targets.map((t) => t.chat));
  async function sendFunnel(job: FunnelDelivery) {
    const message = funnelMessage(job);
    try {
      return (await call(message.method, message.body)) === rejected
        ? "rejected"
        : "delivered";
    } catch {
      return "unknown";
    }
  }
  serveTelegramOperations(
    (method, body) => call(method, JSON.stringify(body)),
    bot.bot_id,
    chats,
    sendFunnel,
  );
  serveReadiness();

  async function sendPending() {
    for (;;) {
      try {
        const pending = await claimFunnel();
        if (pending) {
          if ((await dispatchFunnel(pending.id)) === "send")
            await acknowledgeFunnel(pending.id, await sendFunnel(pending));
          continue;
        }
      } catch {
        console.error("Funnel delivery processing delayed");
      }
      await delay(1000);
    }
  }
  sendPending().catch(() => console.error("Funnel delivery stopped"));
  for (;;) {
    try {
      const updates = z.array(incoming).parse(
        await call(
          "getUpdates",
          JSON.stringify({
            offset,
            timeout: 20,
            allowed_updates: [
              "message",
              "callback_query",
              "chat_join_request",
              "chat_member",
            ],
          }),
        ),
      );
      for (const update of updates) {
        const join = joinRequest.safeParse(update.chat_join_request);
        const membership = membershipUpdate.safeParse(update.chat_member);
        const communityEvent = join.success
          ? { event: join.data }
          : membership.success
            ? { membership: membership.data }
            : undefined;
        if (
          communityEvent &&
          chats.has(
            String(
              (communityEvent.event ?? communityEvent.membership)!.chat.id,
            ),
          )
        ) {
          const response = await fetch(
            new URL("/internal/community/join", process.env.API_URL),
            {
              method: "POST",
              headers: {
                Authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                updateId: update.update_id,
                ...communityEvent,
              }),
              signal: AbortSignal.timeout(20000),
            },
          );
          if (!response.ok) throw new Error("Community admission delayed");
        }
        const outcome = await processUpdate(update);
        if (outcome && !("queued" in outcome)) {
          const message = delivery(outcome.chat, outcome.reply);
          const sent = await call(message.method, message.body);
          await outcome.acknowledge(
            sent === rejected ? "rejected" : "delivered",
          );
        }
        if (outcome && update.callback_query)
          await call(
            "answerCallbackQuery",
            JSON.stringify({ callback_query_id: update.callback_query.id }),
          );
        offset = update.update_id + 1;
      }
    } catch {
      console.error("Telegram update processing delayed");
      await delay(2000);
    }
  }
}
if (process.env.TELEGRAM_CONFIG_FILE)
  await run(process.env.TELEGRAM_CONFIG_FILE).catch((error: unknown) => {
    const reason =
      error instanceof z.ZodError
        ? "invalid fields"
        : error instanceof Error
          ? error.name
          : "unknown";
    console.error("Telegram configuration or connection unavailable", reason);
    process.exitCode = 1;
  });
else serveReadiness();
