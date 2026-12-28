import type { Topics } from "./adapters/interests.js";
import { z } from "zod";
import { funnelBodyBytes } from "../../../../packages/contracts/communications.js";
import {
  funnelMediaId,
  funnelAck,
  funnelBotPath,
  funnelCommand,
  funnelDispatchRequest,
  funnelEvent,
  funnelPath,
} from "../../../../packages/contracts/funnels.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { authorizeAuthor, accountForAuthorRoute } from "../delegation/index.js";
import { hasConfirmedPurchase, publishedClubOffer } from "../commerce/index.js";
import {
  confirmedTelegram,
  confirmedTelegramAccount,
} from "../identity/index.js";
import {
  applyFunnelCommand,
  privateMedia,
  claimFunnelDelivery,
  dispatchFunnelDelivery,
  receiveFunnelEvent,
  settleFunnelDelivery,
} from "./adapters/database.js";

import { funnelPublications as readHandouts } from "./adapters/database.js";
export function funnelPublications() {
  return readHandouts();
}
import { knownSource as findSource } from "./adapters/database.js";
export function knownSource(tag: string) {
  return findSource(tag);
}
import * as people from "./adapters/people.js";
export function funnelPeople() {
  return people.funnelPeople(process.env.TELEGRAM_BOT_ID ?? "controlled");
}
import {
  appOpen,
  appOpenBytes,
  blockPath,
  blockReport,
  profilePath,
  profileReport,
  unnamedPath,
} from "../../../../packages/contracts/telegram-profile.js";
import { readLaunch } from "./app-launch.js";
/** A mini app reports that a person opened it. Only the signature of Telegram names the person. */
export async function handleAppOpen(request: Request) {
  if (request.method !== "POST") return error(405, "post_required");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "json_required");
  const open = appOpen.safeParse(await readJson(request, appOpenBytes));
  if (!open.success) return error(400, "invalid_request");
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  const person = readLaunch(bot, open.data.initData);
  if (!person) return error(403, "invalid_launch");
  if (!(await people.recordAppOpen(bot, person.id, open.data.app)))
    return error(404, "unknown_app");
  await people.saveProfile(bot, person.id, person.name);
  return Response.json({ ok: true });
}
const error = (status: number, error: string) =>
  Response.json({ error }, { status });

import { relayDelivery } from "../../../../packages/runtime/telegram-relay.js";
export async function handleFunnels(
  topics: Topics,
  request: Request,
  publicationCourses: news.PublicationCourses,
) {
  const path = new URL(request.url).pathname;
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  const id = funnelMediaId(path);
  if (id && request.method === "GET") {
    const actor = await authorizeAuthor(request.headers);
    if (actor instanceof Response) return actor;
    return mediaResponse(bot, id);
  }
  if (request.method !== "POST") return error(404, "not_found");
  if (path === funnelPath) {
    const actor = await authorizeAuthor(request.headers);
    if (actor instanceof Response) return actor;
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return error(415, "json_required");
    const command = funnelCommand.safeParse(
      await readJson(request, funnelBodyBytes),
    );
    if (!command.success) return error(400, "invalid_request");
    const owner =
      command.data.action === "test" ||
      (command.data.action === "trial" && command.data.target === "owner")
        ? await confirmedTelegram(actor.accountId)
        : undefined;
    const { status, view } = await applyFunnelCommand(
      topics,
      bot,
      command.data,
      actor.accountId,
      owner,
      {
        send: actor.grants?.includes("send") ?? true,
        trial: actor.grants?.includes("trial") ?? true,
      },
    );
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
    case funnelBotPath + "media": {
      const ref = z
        .strictObject({ id: z.uuid(), delivery: z.uuid() })
        .safeParse(await readJson(request));
      return ref.success
        ? mediaResponse(bot, ref.data.id, ref.data.delivery)
        : error(400, "invalid_media");
    }
    case funnelBotPath + "event": {
      const event = funnelEvent.safeParse(await readJson(request));
      if (!event.success) return error(400, "invalid_update");
      await receiveFunnelEvent(bot, event.data);
      return Response.json({ ok: true });
    }
    case profilePath: {
      const report = profileReport.safeParse(await readJson(request));
      if (!report.success) return error(400, "invalid_profile");
      await people.saveProfile(bot, report.data.id, report.data.name);
      return Response.json({ ok: true });
    }
    case blockPath: {
      const report = blockReport.safeParse(await readJson(request));
      if (!report.success) return error(400, "invalid_block");
      await people.recordBlock(bot, report.data.id, report.data.blocked);
      return Response.json({ ok: true });
    }
    case unnamedPath:
      return Response.json({ contacts: await people.unnamed(bot) });
    case funnelBotPath + "claim":
    case funnelBotPath + "reserve":
      return Response.json(
        await claimFunnelDelivery(
          bot,
          path === funnelBotPath + "reserve",
          request.headers.get("x-telegram-formatting") === "1",
          request.headers.get("x-telegram-messages") === "1",
          request.headers.get("x-telegram-material-cards") === "1",
          request.headers.get("x-telegram-apps") === "1",
          request.headers.get("x-telegram-waitlist") === "1",
        ),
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
          topics,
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
export function pinAnnouncement(
  ...args: Parameters<typeof news.pinAnnouncement>
) {
  return news.pinAnnouncement(...args);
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

import * as live from "./adapters/live.js";
export function liveSessions(...args: Parameters<typeof live.sessions>) {
  return live.sessions(...args);
}
export function editLiveSession(...args: Parameters<typeof live.edit>) {
  return live.edit(...args);
}
export function selectReminder(...args: Parameters<typeof live.reminder>) {
  return live.reminder(...args);
}
export function liveSetting(...args: Parameters<typeof live.preference>) {
  return live.preference(...args);
}

import { workshopCommand } from "../../../../packages/contracts/workshop.js";
import { runWorkshop } from "./adapters/workshops.js";
export async function handleWorkshop(request: Request) {
  if (request.method !== "POST") return error(405, "post_required");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "json_required");
  const parsed = workshopCommand.safeParse(await readJson(request));
  if (!parsed.success) return error(400, "invalid_request");
  const cmd = parsed.data;
  const actor = await accountForAuthorRoute(request.headers);
  const author = actor?.role === "author";
  if (!actor && !("token" in cmd) && cmd.action !== "list")
    return error(401, "sign_in");
  if (!author && ["schedule", "reschedule", "record"].includes(cmd.action))
    return error(403, "author_required");
  const canEmailBackup = Boolean(actor?.email);
  if (!canEmailBackup && "emailBackup" in cmd && cmd.emailBackup)
    return error(403, "verified_email_required");
  if (cmd.action === "schedule" && !(await publishedClubOffer(cmd.offerId)))
    return error(400, "club_offer_required");
  const result = await runWorkshop(actor?.accountId, author, cmd);
  if (result === undefined) return error(401, "sign_in");
  if (result && "identity" in result)
    return Response.json({ ...result, canEmailBackup });
  return result ? Response.json(result) : error(409, "workshop_unavailable");
}
import { dispatchNotice } from "./adapters/workshop-notices.js";
export function dispatchWorkshopNotice() {
  return dispatchNotice();
}

import { stoppedSince } from "./adapters/reach.js";
/** Whether a chat of this bot sent /stop after the moment and has not returned. */
export function stoppedBot(
  query: TransactionQuery,
  telegram: string,
  since: Date,
) {
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  return stoppedSince(query, bot, telegram, since);
}

import { planMerge as combinePreferencesPlan } from "./adapters/merge.js";
export function combinePreferences(
  ...args: Parameters<typeof combinePreferencesPlan>
) {
  return combinePreferencesPlan(...args);
}

import { inspectWorkshop } from "./adapters/workshops.js";
export function inspectTransferWorkshop(
  ...args: Parameters<typeof inspectWorkshop>
) {
  return inspectWorkshop(...args);
}

async function mediaResponse(bot: string, id: string, delivery?: string) {
  const file = await privateMedia(bot, id, delivery);
  if (!file) return error(404, "media_not_found");
  const { asset, data } = file;
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": asset.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition":
        (asset.kind === "document" ? "attachment" : "inline") +
        "; filename*=UTF-8''" +
        encodeURIComponent(asset.name).replaceAll("'", "%27"),
    },
  });
}
