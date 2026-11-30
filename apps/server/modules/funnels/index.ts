import {
  funnelAck,
  funnelBotPath,
  funnelCommand,
  funnelDispatchRequest,
  funnelEvent,
  funnelOutcome,
  funnelPath,
  funnelRelayStarted,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../../../packages/contracts/funnels.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { authorizeAuthor } from "../delegation/index.js";
import { hasConfirmedPurchase } from "../commerce/index.js";
import {
  confirmedTelegram,
  confirmedTelegramAccount,
} from "../identity/index.js";
import {
  applyFunnelCommand,
  claimFunnelDelivery,
  dispatchFunnelDelivery,
  receiveFunnelEvent,
  settleFunnelDelivery,
} from "./adapters/database.js";

import { knownSource as findSource } from "./adapters/database.js";
export function knownSource(tag: string) {
  return findSource(tag);
}
const error = (status: number, error: string) =>
  Response.json({ error }, { status });

async function relayDelivery(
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
    if (response.ok && response.headers.get(funnelRelayStarted) === "started")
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

export async function handleFunnels(
  request: Request,
  publicationCourses: news.PublicationCourses,
) {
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
      view.botUrl = funnelEntryUrl(command.data.source);
    }
    return Response.json(view, { status });
  }

  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return error(403, "forbidden");
  async function purchased(
    query: TransactionQuery,
    telegramId: string,
    offerId: string,
  ) {
    const account = await confirmedTelegramAccount(query, bot, telegramId);
    return (
      account !== undefined && hasConfirmedPurchase(query, account, offerId)
    );
  }
  switch (path) {
    case funnelBotPath + "event": {
      const event = funnelEvent.safeParse(await readJson(request));
      if (!event.success) return error(400, "invalid_update");
      await receiveFunnelEvent(bot, event.data);
      return Response.json({ ok: true });
    }
    case funnelBotPath + "claim":
    case funnelBotPath + "reserve":
      return Response.json(
        await claimFunnelDelivery(bot, path === funnelBotPath + "reserve"),
      );
    case funnelBotPath + "dispatch": {
      const dispatch = funnelDispatchRequest.safeParse(await readJson(request));
      if (
        !dispatch.success ||
        (dispatch.data.controlledOutcome && bot !== "controlled")
      )
        return error(400, "invalid_dispatch");
      const { id, controlledOutcome } = dispatch.data;
      return Response.json(
        await dispatchFunnelDelivery(
          bot,
          id,
          purchased,
          publicationCourses,
          (delivery) =>
            controlledOutcome
              ? Promise.resolve({ outcome: Promise.resolve(controlledOutcome) })
              : relayDelivery(delivery, secret),
        ),
      );
    }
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

import { readDeliveredFiles as readReadDeliveredFiles } from "./adapters/database.js";
export function readDeliveredFiles(ids: string[], includeContent: boolean) {
  return readReadDeliveredFiles(ids, includeContent);
}

export function funnelEntryUrl(source: string) {
  const name = process.env.TELEGRAM_BOT_USERNAME;
  const url = new URL(
    name
      ? "https://t.me/" + encodeURIComponent(name)
      : "https://telegram.invalid/author_platform_bot",
  );
  url.searchParams.set("start", "f_" + source);
  return url.href;
}
import { renewableSources as readRenewableSources } from "./adapters/database.js";
export function renewableSources(tags: string[]) {
  return readRenewableSources(tags);
}

import * as news from "./adapters/announcements.js";
export function publishAnnouncement(
  ...args: Parameters<typeof news.saveAnnouncement>
) {
  return news.saveAnnouncement(...args);
}
export function announcementsFor(...args: Parameters<typeof news.newsFeed>) {
  return news.newsFeed(...args);
}
export function optionalNews(...args: Parameters<typeof news.newsPreference>) {
  return news.newsPreference(...args);
}

export function notifyPublicationReaders(
  ...args: Parameters<typeof news.notifyMaterialReaders>
) {
  return news.notifyMaterialReaders(...args);
}
