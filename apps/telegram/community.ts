import { z } from "zod";
type Call = (method: string, body: Record<string, unknown>) => Promise<unknown>;
export async function observeCommunity(
  call: Call,
  bot: string,
  chat: string,
  person: string,
) {
  const member = (user_id: string) =>
    call("getChatMember", { chat_id: chat, user_id });
  const admin = z.object({
    status: z.literal("administrator"),
    can_invite_users: z.literal(true),
  });
  if (!admin.safeParse(await member(bot)).success) return "unavailable";
  const current = z
    .object({
      status: z.enum([
        "creator",
        "administrator",
        "member",
        "restricted",
        "left",
        "kicked",
      ]),
      is_member: z.boolean().optional(),
    })
    .parse(await member(person));
  if (current.status === "left") return "outside";
  if (
    current.status === "kicked" ||
    (current.status === "restricted" && !current.is_member)
  )
    return "restricted";
  return "member";
}
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  communityCommand,
  inviteUrl,
} from "../../packages/contracts/community.js";
import {
  funnelRelayRequest,
  funnelRelayStarted,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../packages/contracts/funnels.js";
export async function communityOperation(
  call: Call,
  bot: string,
  command: z.infer<typeof communityCommand>,
) {
  const { chat, person, action } = command;
  if (action === "decline") {
    await call("declineChatJoinRequest", { chat_id: chat, user_id: person });
    return { state: "outside" };
  }
  const state = await observeCommunity(call, bot, chat, person);
  if (
    action === "observe" ||
    (state !== "outside" &&
      !(state === "member" && action === "invite" && !chat.startsWith("-100")))
  )
    return { state };
  if (command.action === "approve") {
    if (command.expires <= Date.now() / 1000) return { state: "outside" };
    await call("approveChatJoinRequest", { chat_id: chat, user_id: person });
    return { state: "requested" };
  }
  if (command.action !== "invite") return { state };
  const link = z.object({ invite_link: inviteUrl }).parse(
    await call("createChatInviteLink", {
      chat_id: chat,
      creates_join_request: true,
      expire_date: command.expires,
    }),
  );
  return { state, invite: link.invite_link };
}

export function serveCommunity(
  call: Call,
  bot: string,
  chats: Set<string>,
  sendFunnel?: (delivery: FunnelDelivery) => Promise<FunnelOutcome>,
) {
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const secret = process.env.TELEGRAM_INTERNAL_SECRET;
    const relay = req.url === "/funnel-delivery" ? sendFunnel : undefined;
    if (
      !secret ||
      req.headers.authorization !== "Bearer " + secret ||
      (!relay && req.url !== "/community") ||
      req.method !== "POST"
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      const limit = relay ? 32768 : 4096;
      for await (const chunk of req as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > limit) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (relay) {
        const { delivery, startBefore } = funnelRelayRequest.parse(body);
        if (res.destroyed || Date.now() >= startBefore) {
          res.writeHead(503).end();
          return;
        }
        const outcome = relay(delivery);
        res.setHeader("Content-Type", "application/json");
        res.setHeader(funnelRelayStarted, "started");
        res.flushHeaders();
        res.end(JSON.stringify(await outcome));
        return;
      }
      const command = communityCommand.parse(body);
      if (!chats.has(command.chat)) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(await communityOperation(call, bot, command)));
    } catch {
      res.writeHead(503).end();
    }
  }
  createServer((req, res) => {
    handle(req, res).catch(() => res.destroy());
  }).listen(8081);
}
