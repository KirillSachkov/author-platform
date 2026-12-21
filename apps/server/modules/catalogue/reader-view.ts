import { publishedProgrammes } from "./adapters/database.js";
import { randomUUID } from "node:crypto";
import {
  readerView,
  viewCookie,
} from "../../../../packages/contracts/reader-view.js";
import { resolveAccount } from "../identity/index.js";
import { accountForAuthorRoute } from "../delegation/index.js";
import { simulatedReader, withSimulatedReader } from "../access/index.js";

// Only catalogue reads can use this projection. Never issue or replace a session.
export async function catalogueRequest(
  req: Request,
  handle: (req: Request) => Promise<Response>,
) {
  const value = req.headers
    .get("cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(viewCookie + "="));
  if (!value) return handle(req);
  if (req.method !== "GET" || process.env.STAND_SERVER_PREVIEW !== "1")
    return new Response(null, { status: 403 });
  const view = readerView.safeParse(value.slice(viewCookie.length + 1));
  if (
    !view.success ||
    view.data === "guest" ||
    (await resolveAccount(req.headers))?.role !== "author"
  )
    return new Response(null, { status: 403 });
  if (
    view.data !== "member" &&
    view.data !== "registered" &&
    !(await publishedProgrammes([view.data])).length
  )
    return new Response(null, { status: 404 });
  return withSimulatedReader({ accountId: randomUUID(), view: view.data }, () =>
    handle(req),
  );
}

export function catalogueAccount(headers: Headers, delegated = false) {
  const reader = simulatedReader();
  return reader
    ? {
        accountId: reader.accountId,
        email: "reader@example.test",
        role: "buyer" as const,
      }
    : delegated
      ? accountForAuthorRoute(headers)
      : resolveAccount(headers);
}
