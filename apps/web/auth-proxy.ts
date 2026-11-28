import {
  contextPath,
  connectPath,
  revokePath,
  authorContext,
} from "../../packages/contracts/delegation.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import {
  accountView,
  authorView,
  authSuccess,
} from "../../packages/contracts/identity.js";
import {
  telegramBeginResult,
  telegramLinkResult,
  telegramStatusResult,
} from "../../packages/contracts/telegram.js";

const maxBodyBytes = 4096;
const telegramPrefix = "/api/v1/auth/telegram/";
const contactPrefix = "/api/v1/account/contact/";
const contactResult = z.object({
  id: z.uuid(),
  botUrl: z.url().optional(),
  confirmationCode: z.string().optional(),
});

export function isAccountApiRoute(request: IncomingMessage) {
  switch (request.url) {
    case contextPath:
    case "/api/v1/account":
    case "/api/v1/author":
    case `${telegramPrefix}link`:
      return request.method === "GET";
    case connectPath:
    case revokePath:
    case "/api/v1/auth/request-code":
    case "/api/v1/auth/sign-in":
    case "/api/v1/auth/sign-out":
    case `${telegramPrefix}begin`:
    case `${telegramPrefix}status`:
    case `${telegramPrefix}complete`:
    case `${telegramPrefix}cancel`:
    case `${contactPrefix}begin`:
    case `${contactPrefix}current`:
    case `${contactPrefix}next`:
    case `${contactPrefix}cancel`:
    case `${contactPrefix}status`:
      return request.method === "POST";
    default:
      return false;
  }
}

function successSchema(request: IncomingMessage) {
  if (request.url === contextPath) return authorContext;
  switch (request.url) {
    case "/api/v1/author":
      return authorView;
    case `${telegramPrefix}begin`:
      return telegramBeginResult;
    case `${telegramPrefix}status`:
      return telegramStatusResult;
    case `${telegramPrefix}link`:
      return telegramLinkResult;
    case `${contactPrefix}begin`:
      return contactResult.extend({ state: z.literal("current") });
    case `${contactPrefix}current`:
    case `${contactPrefix}next`:
      return contactResult.extend({ state: z.enum(["next", "done"]) });
    case `${contactPrefix}cancel`:
      return contactResult.extend({ state: z.literal("cancelled") });
    case `${contactPrefix}status`:
      return contactResult.extend({
        state: z.enum(["current", "next", "done", "cancelled", "conflict"]),
      });
    default:
      return request.method === "GET" ? accountView : authSuccess;
  }
}

function sendError(response: ServerResponse, status: number, error: string) {
  response
    .writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(status === 413 ? { Connection: "close" } : {}),
    })
    .end(JSON.stringify({ error }));
}

function hasSameOrigin(request: IncomingMessage) {
  const { host, origin } = request.headers;
  if (
    !host ||
    /[\s/\\@?#]/.test(host) ||
    request.headersDistinct.host?.length !== 1 ||
    !origin
  ) {
    return false;
  }
  try {
    return new URL(`http://${host}`).origin === origin;
  } catch {
    return false;
  }
}

async function readPostBody(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<string | undefined> {
  if (!hasSameOrigin(request)) {
    sendError(response, 403, "forbidden");
    return;
  }

  const mediaType = request.headers["content-type"]?.split(";")[0];
  if (mediaType?.trim().toLowerCase() !== "application/json") {
    sendError(response, 415, "unsupported_media_type");
    return;
  }

  if (Number(request.headers["content-length"]) > maxBodyBytes) {
    sendError(response, 413, "payload_too_large");
    return;
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({
    destroyOnReturn: false,
  }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      sendError(response, 413, "payload_too_large");
      return;
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  try {
    JSON.parse(body);
    return body;
  } catch {
    sendError(response, 400, "invalid_json");
    return;
  }
}

export async function proxyAccountApi(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const contact = request.url?.startsWith(contactPrefix);
  if (contact && request.headers.authorization !== undefined) {
    sendError(response, 401, "sign_in_required");
    request.resume();
    return;
  }
  const headers = new Headers();
  if (request.headers.cookie) headers.set("Cookie", request.headers.cookie);

  try {
    let body: string | undefined;
    if (request.method === "POST") {
      body = await readPostBody(request, response);
      if (body === undefined) {
        request.resume();
        return;
      }
      headers.set("Content-Type", "application/json");
    }

    const upstream = await fetch(
      new URL(request.url ?? "", process.env.API_URL),
      {
        method: request.method ?? "GET",
        headers,
        ...(body === undefined ? {} : { body }),
        redirect: "error",
        // SMTP bounds its own network exchange. A shorter proxy deadline could
        // report a failure after the replacement code has already been sent.
        ...(request.url === "/api/v1/auth/request-code" ||
        request.url === `${contactPrefix}begin` ||
        request.url === `${contactPrefix}current`
          ? {}
          : { signal: AbortSignal.timeout(5000) }),
      },
    );
    const result =
      upstream.status === 200
        ? JSON.stringify(successSchema(request).parse(await upstream.json()))
        : Buffer.from(await upstream.arrayBuffer());
    const telegram = request.url?.startsWith(telegramPrefix);
    const cookies =
      !contact &&
      (!telegram ||
        (request.url === `${telegramPrefix}complete` &&
          upstream.status === 200))
        ? upstream.headers.getSetCookie()
        : [];
    response
      .writeHead(upstream.status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...(cookies.length ? { "Set-Cookie": cookies } : {}),
      })
      .end(result);
  } catch {
    sendError(response, 502, "unavailable");
  }
}

export async function readAuthorAccess(
  cookie: string | undefined,
): Promise<200 | 401 | 403 | 503> {
  if (!cookie) return 401;
  try {
    const response = await fetch(
      new URL("/api/v1/author", process.env.API_URL),
      {
        headers: { Cookie: cookie },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 401 || response.status === 403)
      return response.status;
    if (response.status !== 200) return 503;
    authorView.parse(await response.json());
    return 200;
  } catch {
    return 503;
  }
}
