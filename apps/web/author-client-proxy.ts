import type { IncomingMessage, ServerResponse } from "node:http";
import {
  endpointPath,
  invokePath,
  invocationBytes,
} from "../../packages/contracts/author-connections.js";
import { clubPlansHeader } from "../../packages/contracts/commerce.js";
import { readJsonBody } from "./auth-proxy.js";
export function isAuthorClient(url: string | undefined) {
  return url === endpointPath || url === invokePath;
}
export async function proxyAuthorClient(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const fail = (status: number) => {
    req.resume();
    res
      .writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      })
      .end(
        JSON.stringify({
          error: status === 401 ? "sign_in_required" : "unavailable",
        }),
      );
  };
  const read = req.url === endpointPath;
  if (!isAuthorClient(req.url) || req.method !== (read ? "GET" : "POST"))
    return fail(404);
  const auth = req.headers.authorization;
  const plans = req.headers[clubPlansHeader.toLowerCase()];
  if (
    req.headers.cookie !== undefined ||
    req.headers.origin !== undefined ||
    req.headers["sec-fetch-site"] !== undefined ||
    (read
      ? auth !== undefined
      : !/^Bearer remote-[A-Za-z0-9_-]{43}$/.test(auth ?? ""))
  )
    return fail(401);
  const body = read ? undefined : await readJsonBody(req, res, invocationBytes);
  if (!read && body === undefined) {
    req.resume();
    return;
  }
  try {
    const result = await fetch(
      new URL(read ? endpointPath : invokePath, process.env.API_URL),
      {
        method: req.method,
        headers: auth
          ? {
              "content-type": "application/json",
              authorization: auth,
              ...(typeof plans === "string"
                ? { [clubPlansHeader]: plans }
                : {}),
            }
          : {},
        ...(body !== undefined ? { body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      },
    );
    const reply = await result.text();
    res
      .writeHead(result.status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      })
      .end(reply || JSON.stringify({ error: "unavailable" }));
  } catch {
    fail(503);
  }
}
