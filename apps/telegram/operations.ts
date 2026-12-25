import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { communityCommand } from "../../packages/contracts/community.js";
import {
  funnelRelayRequest,
  funnelRelayStarted,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../packages/contracts/funnels.js";
import { communityOperation } from "./community.js";
type Call = Parameters<typeof communityOperation>[0];
async function relayFunnel(
  body: unknown,
  res: ServerResponse,
  relay: (delivery: FunnelDelivery) => Promise<FunnelOutcome>,
) {
  const { delivery, startBefore } = funnelRelayRequest.parse(body);
  if (res.destroyed || Date.now() >= startBefore) {
    res.writeHead(503, { [funnelRelayStarted]: "rejected" }).end();
    return;
  }
  const outcome = relay(delivery);
  res.setHeader("Content-Type", "application/json");
  res.setHeader(funnelRelayStarted, "started");
  res.flushHeaders();
  res.end(JSON.stringify(await outcome));
}
export function serveTelegramOperations(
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
      const limit = relay ? 128 * 1024 : 4096;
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
        await relayFunnel(body, res, relay);
        return;
      }
      const command = communityCommand.parse(body);
      // Reading a membership changes nothing. The former course group is known
      // to the application only.
      const reading =
        command.action === "observe" || command.action === "ready";
      if (!reading && !chats.has(command.chat)) {
        const allowed =
          command.action === "remove" &&
          (
            await fetch(
              new URL("/internal/community/managed", process.env.API_URL),
              {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + secret,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(command),
                signal: AbortSignal.timeout(3000),
                redirect: "error",
              },
            )
          ).status === 204;
        if (!allowed) {
          res.writeHead(403).end();
          return;
        }
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(await communityOperation(call, bot, command)));
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(503).end();
    }
  }
  createServer((req, res) => {
    handle(req, res).catch(() => res.destroy());
  }).listen(8081);
}
