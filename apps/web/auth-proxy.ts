import {
  profilesPath,
  profilesView,
} from "../../packages/contracts/author-connections.js";
import { localRolePath } from "../../packages/contracts/local-roles.js";
import { localRequest } from "./local-roles.js";
import {
  contextPath,
  connectPath,
  revokePath,
  authorContext,
} from "../../packages/contracts/delegation.js";
import { TLSSocket } from "node:tls";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  contactPaths,
  isContactPath,
  parseContactResponse,
} from "../../packages/contracts/contact-result.js";
import {
  accountView,
  normalizedEmail,
  authorView,
  authSuccess,
} from "../../packages/contracts/identity.js";
import {
  telegramBeginResult,
  telegramLinkResult,
  telegramStatusResult,
} from "../../packages/contracts/telegram.js";

const telegramPrefix = "/api/v1/auth/telegram/";

export function isAccountApiRoute(request: IncomingMessage) {
  if (isContactPath(request.url)) return request.method === "POST";
  switch (request.url) {
    case profilesPath:
      return request.method === "GET" || request.method === "POST";
    case contextPath:
    case "/api/v1/account":
    case "/api/v1/author":
    case `${telegramPrefix}link`:
      return request.method === "GET";
    case localRolePath:
      return request.method === "POST" && localRequest.getStore() === true;
    case connectPath:
    case revokePath:
    case "/api/v1/auth/request-code":
    case "/api/v1/auth/sign-in":
    case "/api/v1/auth/sign-out":
    case `${telegramPrefix}begin`:
    case `${telegramPrefix}status`:
    case `${telegramPrefix}complete`:
    case `${telegramPrefix}cancel`:
      return request.method === "POST";
    default:
      return false;
  }
}

function successSchema(request: IncomingMessage) {
  if (request.url === contextPath) return authorContext;
  if (request.url === profilesPath) return profilesView;
  switch (request.url) {
    case "/api/v1/author":
      return authorView;
    case `${telegramPrefix}begin`:
      return telegramBeginResult;
    case `${telegramPrefix}status`:
      return telegramStatusResult;
    case `${telegramPrefix}link`:
      return telegramLinkResult;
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

export function hasSameOrigin(request: IncomingMessage) {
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
    const scheme = request.socket instanceof TLSSocket ? "https" : "http";
    return new URL(`${scheme}://${host}`).origin === origin;
  } catch {
    return false;
  }
}

export async function readPostBody(
  request: IncomingMessage,
  response: ServerResponse,
  maxBodyBytes = 4096,
): Promise<string | undefined> {
  if (!hasSameOrigin(request)) {
    sendError(response, 403, "forbidden");
    return;
  }

  return readJsonBody(request, response, maxBodyBytes);
}
export async function readJsonBody(
  request: IncomingMessage,
  response: ServerResponse,
  maxBodyBytes: number,
) {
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

async function contactReply(
  path: Parameters<typeof parseContactResponse>[0],
  response: Response,
) {
  const result = parseContactResponse(
    path,
    response.status,
    await response.json(),
  );
  if (result.ok && result.body.preview) {
    const { email } = result.body.preview;
    if (normalizedEmail.parse(email) !== email)
      throw new TypeError("Invalid merge address");
  }
  return JSON.stringify(result.body);
}

export async function proxyAccountApi(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const contact = isContactPath(request.url) ? request.url : undefined;
  if (
    (contact || request.url === profilesPath) &&
    request.headers.authorization !== undefined
  ) {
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
    // The bot names this browser to the person who confirms the request.
    if (
      request.url === `${telegramPrefix}begin` &&
      request.headers["user-agent"]
    )
      headers.set("User-Agent", request.headers["user-agent"].slice(0, 512));

    if (
      request.url === localRolePath &&
      localRequest.getStore() &&
      process.env.STAND_ROLE_KEY
    )
      headers.set("X-Stand-Role-Key", process.env.STAND_ROLE_KEY);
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
        contact === contactPaths.begin ||
        contact === contactPaths.current
          ? {}
          : { signal: AbortSignal.timeout(5000) }),
      },
    );
    const result = contact
      ? await contactReply(contact, upstream)
      : upstream.status === 200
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
