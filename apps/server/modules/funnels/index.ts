import {
  funnelAck,
  funnelBotPath,
  funnelCommand,
  funnelEvent,
  funnelPath,
} from "../../../../packages/contracts/funnels.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import { confirmedTelegram } from "../identity/index.js";
import {
  applyFunnelCommand,
  claimFunnelDelivery,
  receiveFunnelEvent,
  settleFunnelDelivery,
} from "./adapters/database.js";

const error = (status: number, error: string) =>
  Response.json({ error }, { status });

export async function handleFunnels(request: Request) {
  const path = new URL(request.url).pathname;
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  if (request.method !== "POST") return error(404, "not_found");
  if (path === funnelPath) {
    const actor = await authorizeAuthor(request.headers);
    if (actor instanceof Response) return actor;
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return error(415, "json_required");
    const command = funnelCommand.safeParse(
      await readJson(request, 512 * 1024),
    );
    if (!command.success) return error(400, "invalid_request");
    const owner =
      command.data.action === "test"
        ? await confirmedTelegram(actor.accountId)
        : undefined;
    const { status, view } = await applyFunnelCommand(bot, command.data, owner);
    if (status === 200 && command.data.action === "entry") {
      const name = process.env.TELEGRAM_BOT_USERNAME;
      const url = new URL(
        name
          ? "https://t.me/" + encodeURIComponent(name)
          : "https://telegram.invalid/author_platform_bot",
      );
      url.searchParams.set("start", "f_" + command.data.source);
      view.botUrl = url.href;
    }
    return Response.json(view, { status });
  }

  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return error(403, "forbidden");
  switch (path) {
    case funnelBotPath + "event": {
      const event = funnelEvent.safeParse(await readJson(request));
      if (!event.success) return error(400, "invalid_update");
      await receiveFunnelEvent(bot, event.data);
      return Response.json({ ok: true });
    }
    case funnelBotPath + "claim":
      return Response.json(await claimFunnelDelivery(bot));
    case funnelBotPath + "ack": {
      const ack = funnelAck.safeParse(await readJson(request));
      if (!ack.success) return error(400, "invalid_acknowledgement");
      await settleFunnelDelivery(bot, ack.data.id, ack.data.outcome);
      return Response.json({ ok: true });
    }
    default:
      return error(404, "not_found");
  }
}
