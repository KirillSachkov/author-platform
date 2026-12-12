import { createHash, timingSafeEqual } from "node:crypto";
import { eventPage } from "../../../../packages/contracts/event-feed.js";
import { requireAuthor } from "../identity/index.js";
import { readEvents, recordVisit as appendVisit } from "./adapters/database.js";
export function recordVisit(
  type: "programme.opened" | "lesson.opened" | "offer.opened",
  objects: Record<string, string | null | { kind: "course"; id: string }[]>,
  clubCourses: string[] = [],
) {
  return appendVisit(type, objects, clubCourses);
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
    const author = await requireAuthor(request.headers);
    if (!author.ok)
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

import { hasOpened as opened } from "./adapters/database.js";
export function hasOpened(...args: Parameters<typeof opened>) {
  return opened(...args);
}
