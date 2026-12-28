import {
  matchesChannel,
  messageChannel,
} from "../../packages/contracts/message-channels.js";
import { pollRedirects, redirectDestination } from "./redirect.js";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { serveReadiness } from "../../packages/runtime/readiness.js";
import {
  cabinetAddress,
  processUpdate,
  delivery,
  claimFunnel,
  mediaFor,
  dispatchFunnel,
  acknowledgeFunnel,
  funnelMessage,
} from "./delivery.js";

import { publishAbout, publishCommands, publishNotice } from "./notice.js";
import { blockOf, rememberSender, reportBlock, reviewNames } from "./names.js";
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
  message_channels: z.unknown().optional(),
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
const blocked = Symbol("blocked");
async function run(file: string) {
  const redirect = process.env.TELEGRAM_REDIRECT_FILE;
  if (redirect && process.env.TELEGRAM_CONFIG_FILE)
    throw new Error("Conflicting bot modes");
  if (!redirect) cabinetAddress(process.env.TELEGRAM_ACCOUNT_URL);
  const settings: unknown = JSON.parse(await readFile(file, "utf8"));
  const bot = config.parse(settings);
  const destination = redirect ? redirectDestination(settings) : null;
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
        method === "approveChatJoinRequest" &&
        reply.error_code === 400 &&
        reply.description?.includes("HIDE_REQUESTER_MISSING")
      )
        return false;
      // Telegram found no such participant. An unknown person or group is a
      // different error and stays unavailable.
      if (
        method === "getChatMember" &&
        reply.error_code === 400 &&
        reply.description?.includes("member not found")
      )
        return { status: "left" };
      if (method === "getChat" && reply.error_code === 400) return null;
      // Another refusal, such as a chat the person has never started, is not a block.
      if (
        method.startsWith("send") &&
        reply.error_code === 403 &&
        /blocked by the user|user is deactivated/.test(reply.description ?? "")
      )
        return blocked;
      if (
        (method === "answerCallbackQuery" && reply.error_code === 400) ||
        (method.startsWith("send") &&
          (reply.error_code === 403 || reply.error_code === 400))
      )
        return rejected;
      throw new Error("Telegram request unsuccessful");
    }
    if (method === "sendMediaGroup")
      return z.array(sentMessage).min(2).max(10).parse(reply.result);
    if (method.startsWith("send")) return sentMessage.parse(reply.result);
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
  // A separate process for the previous bot has no application API,
  // membership actions, author queue or delivery worker.
  if (destination) {
    serveReadiness();
    for (;;) {
      try {
        offset = await pollRedirects(call, destination, offset);
      } catch {
        console.error("Previous bot polling delayed");
        await delay(2000);
      }
    }
  }
  const chats = new Set(bot.communities?.targets.map((t) => t.chat));
  // Only one reservation is processed at a time. Resolve media and verify
  // a channel before the API takes the final eligibility locks.
  let prepared:
    | {
        id: string;
        chat: string;
        channel: FunnelDelivery["channel"];
        assets: Map<string, Blob>;
      }
    | undefined;
  async function prepare(job: FunnelDelivery) {
    const assets = await mediaFor(job);
    if (job.channel) {
      if (
        messageChannel(job.channel, bot.message_channels, [...chats]) !==
        job.chat
      )
        return;
      const chat = await call("getChat", JSON.stringify({ chat_id: job.chat }));
      if (!matchesChannel(job.channel, job.chat, chat)) return;
    }
    prepared = { id: job.id, chat: job.chat, channel: job.channel, assets };
  }
  async function sendFunnel(job: FunnelDelivery) {
    const ready = prepared?.id === job.id ? prepared : undefined;
    if (
      (job.media || job.channel) &&
      (!ready ||
        ready.id !== job.id ||
        ready.chat !== job.chat ||
        ready.channel !== job.channel)
    )
      return "rejected";
    if (ready) prepared = undefined;
    try {
      const message = funnelMessage(job, ready?.assets);
      const result = await call(message.method, message.body);
      if (result === blocked && !job.channel)
        reportBlock(job.chat, true).catch(() =>
          console.error("Telegram block not saved"),
        );
      if (result === rejected || result === blocked) return "rejected";
      if (
        message.method === "sendMediaGroup" &&
        (!Array.isArray(result) || result.length !== job.media?.length)
      )
        return "unknown";
      return "delivered";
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
          try {
            try {
              await prepare(pending);
            } catch {
              console.error("Telegram attachment or channel unavailable");
            }
            if ((await dispatchFunnel(pending.id)) === "send")
              await acknowledgeFunnel(pending.id, await sendFunnel(pending));
          } finally {
            prepared = undefined;
          }
          continue;
        }
      } catch {
        console.error("Funnel delivery processing delayed");
      }
      await delay(1000);
    }
  }
  sendPending().catch(() => console.error("Funnel delivery stopped"));
  await publishCommands(call);
  let noticeSince = await publishNotice(call);
  await publishAbout(call);
  // An edit in BotFather is put back within the hour.
  async function keepNotice() {
    for (;;) {
      await delay(noticeSince === undefined ? 300_000 : 3_600_000);
      await publishCommands(call);
      noticeSince = await publishNotice(call, noticeSince);
      await publishAbout(call);
    }
  }
  async function keepNames() {
    for (;;) {
      let reviewed = 0;
      try {
        reviewed = await reviewNames((id) =>
          call("getChat", JSON.stringify({ chat_id: id })),
        );
      } catch {
        console.error("Telegram names review delayed");
      }
      await delay(reviewed ? 1000 : 600_000);
    }
  }
  keepNames().catch(() => console.error("Telegram names review stopped"));
  keepNotice().catch(() => console.error("Telegram start notice stopped"));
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
              "my_chat_member",
            ],
          }),
        ),
      );
      for (const update of updates) {
        const change = blockOf(update);
        // A lost report delays nobody: the next message or refusal corrects it.
        if (change)
          reportBlock(change.id, change.blocked).catch(() =>
            console.error("Telegram block not saved"),
          );
        const join = joinRequest.safeParse(update.chat_join_request);
        const membership = membershipUpdate.safeParse(
          update.chat_member ?? update.my_chat_member,
        );
        const communityEvent = join.success
          ? { event: join.data }
          : membership.success
            ? { membership: membership.data, own: !!update.my_chat_member }
            : undefined;
        if (
          communityEvent &&
          (communityEvent.membership ||
            chats.has(String(communityEvent.event.chat.id)))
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
        const outcome = await processUpdate(update, noticeSince);
        if (outcome && !("queued" in outcome)) {
          const message = delivery(outcome.chat, outcome.reply);
          const sent = await call(message.method, message.body);
          await outcome.acknowledge(
            sent === rejected || sent === blocked ? "rejected" : "delivered",
          );
        }
        if (outcome && update.callback_query)
          await call(
            "answerCallbackQuery",
            JSON.stringify({ callback_query_id: update.callback_query.id }),
          );
        rememberSender(update).catch(() =>
          console.error("Telegram name not saved"),
        );
        offset = update.update_id + 1;
      }
    } catch {
      console.error("Telegram update processing delayed");
      await delay(2000);
    }
  }
}
const file =
  process.env.TELEGRAM_REDIRECT_FILE ?? process.env.TELEGRAM_CONFIG_FILE;
if (file)
  await run(file).catch((error: unknown) => {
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
