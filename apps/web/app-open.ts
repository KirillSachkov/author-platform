import type { IncomingMessage, ServerResponse } from "node:http";
import {
  appOpenBytes,
  appOpenPath,
} from "../../packages/contracts/telegram-profile.js";
import { readPostBody } from "./auth-proxy.js";

/** A mini app of the same site reports its opening. The API checks Telegram's signature. */
export async function proxyAppOpen(req: IncomingMessage, res: ServerResponse) {
  const body = await readPostBody(req, res, appOpenBytes);
  if (body === undefined) {
    req.resume();
    return;
  }
  const reply = await fetch(new URL(appOpenPath, process.env.API_URL), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  await reply.body?.cancel();
  res
    .writeHead(reply.ok ? 204 : reply.status, { "Cache-Control": "no-store" })
    .end();
}
