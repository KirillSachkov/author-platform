import { createHash, timingSafeEqual } from "node:crypto";
import { eventPage } from "../../../../packages/contracts/event-feed.js";
import { authorizeAuthor } from "../delegation/index.js";
import {
  hasContact,
  readEvents,
  recordVisit as appendVisit,
} from "./adapters/database.js";
export function recordVisit(
  type: "programme.opened" | "lesson.opened" | "offer.opened",
  objects: Record<string, string | null | { kind: "course"; id: string }[]>,
  clubCourses: string[] = [],
) {
  return appendVisit(type, objects, clubCourses);
}

/** Whether this person is in the journal of the bot: by an entry, a plain start,
    a linked cabinet or a group. An unfinished sign-in leaves no contact. */
export function knownContact(
  query: TransactionQuery,
  bot: string,
  person: string,
) {
  return hasContact(query, bot, person);
}

import { startedPeople as readStartedPeople } from "./adapters/database.js";
/** Telegram numbers of those who started the bot, by a link or plainly. */
export function startedPeople(query: TransactionQuery, bot: string) {
  return readStartedPeople(query, bot);
}

import { contactPeople as readContactPeople } from "./adapters/database.js";
/** Telegram numbers of everyone in the journal of this bot. */
export function contactPeople(bot: string) {
  return readContactPeople(bot);
}

import * as audience from "./adapters/audience.js";
/** Who entered the bot, by which link and when. */
export function botEntries(bot: string) {
  return audience.botEntries(bot);
}
/** When people used the site, what they opened and the views the author wrote down. */
export function siteVisits(author: string | null) {
  return audience.siteVisits(author);
}
/** What happened to one person, newest first. */
export function personHistory(contact: string | null, accounts: string[]) {
  return audience.personHistory(contact, accounts);
}

export async function handleEvents(request: Request) {
  if (request.method !== "GET")
    return Response.json({ error: "read_only" }, { status: 405 });
  const auth = request.headers.get("authorization");
  if (auth !== null) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(auth)?.[1];
    const configured = process.env.CRM_READER_SHA256 ?? "";
    if (
      !token ||
      !/^[a-f0-9]{64}$/.test(configured) ||
      !timingSafeEqual(
        createHash("sha256").update(token).digest(),
        Buffer.from(configured, "hex"),
      )
    )
      return Response.json({ error: "reader_required" }, { status: 401 });
  } else {
    const author = await authorizeAuthor(request.headers);
    if (author instanceof Response)
      return Response.json(
        { error: "author_required" },
        { status: author.status },
      );
  }
  const page = eventPage(new URL(request.url).searchParams);
  return page
    ? Response.json(await readEvents(page.after, page.limit))
    : Response.json({ error: "invalid_page" }, { status: 400 });
}

import { materialDeliveries as readMaterialDeliveries } from "./adapters/database.js";
export function materialDeliveries(account: string) {
  return readMaterialDeliveries(account);
}

import { accountHistory as readBasis } from "./adapters/database.js";
export function accountHistory(account: string) {
  return readBasis(account);
}

import { z } from "zod";
import {
  reportPath,
  contactPath,
  viewsPath,
} from "../../../../packages/contracts/event-feed.js";
import { manualViews } from "../../../../packages/contracts/analytics.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { recordViews, reportSnapshot } from "./adapters/database.js";
import { salesReport, contactHistory } from "./report.js";

export async function handleReport(
  request: Request,
  knownSource: (tag: string) => Promise<string | null>,
  activeMembers: Parameters<typeof reportSnapshot>[0],
) {
  const error = (status: number) =>
    Response.json(
      {
        error:
          status === 401 || status === 403
            ? "author_required"
            : "invalid_request",
      },
      { status },
    );
  if (request.headers.has("authorization")) return error(403);
  const author = await authorizeAuthor(request.headers);
  if (author instanceof Response) return error(author.status);
  const { pathname, searchParams: query } = new URL(request.url);
  if (pathname === viewsPath) {
    if (request.method !== "POST") return error(405);
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return error(415);
    const input = manualViews.safeParse(await readJson(request));
    if (!input.success || query.size || !(await knownSource(input.data.source)))
      return error(400);
    await recordViews(input.data.source, input.data.views);
    return Response.json(input.data);
  }
  if (request.method !== "GET") return error(405);
  if (pathname === reportPath && !query.size) {
    const { events, members, owners } = await reportSnapshot(activeMembers);
    return Response.json(salesReport(events, members, owners));
  }
  const contact = z.uuid().safeParse(query.get("contact"));
  if (pathname === contactPath && contact.success && query.size === 1) {
    const { events, nextCursor } = await readEvents("0", null);
    return Response.json({
      events: contactHistory(events, contact.data),
      nextCursor,
    });
  }
  return error(400);
}
import { hasOpened as opened } from "./adapters/database.js";
export function hasOpened(...args: Parameters<typeof opened>) {
  return opened(...args);
}

import type { AccountPair } from "../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { combineCourseStarts as transferStarts } from "./adapters/database.js";
export function combineCourseStarts(
  query: TransactionQuery,
  pair: AccountPair,
) {
  return transferStarts(query, pair.source, pair.destination);
}

/** The first known source of every confirmed order. */
export async function orderSources(
  activeMembers: Parameters<typeof reportSnapshot>[0],
) {
  const { events, members, owners } = await reportSnapshot(activeMembers);
  const { orders } = salesReport(events, members, owners);
  return new Map(orders.map((o) => [o.order, o.first]));
}
