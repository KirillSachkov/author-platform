import type { IncomingMessage, ServerResponse } from "node:http";
import {
  supportCommand,
  supportPath,
  supportResults,
  type SupportCommand,
} from "../../packages/contracts/support.js";
import { readPostBody } from "./auth-proxy.js";

export async function sendSupportCommand(
  req: IncomingMessage,
  command: SupportCommand,
) {
  return fetch(new URL(supportPath, process.env.API_URL), {
    method: "POST",
    headers: {
      Cookie: req.headers.cookie ?? "",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    redirect: "error",
    ...(command.action === "list" || command.action === "read"
      ? {
          signal: AbortSignal.timeout(command.action === "read" ? 20000 : 5000),
        }
      : {}),
  });
}

export async function proxySupport(req: IncomingMessage, res: ServerResponse) {
  const body = await readPostBody(req, res);
  if (body === undefined) {
    req.resume();
    return;
  }
  const command = supportCommand.safeParse(JSON.parse(body));
  let status = 400;
  let result: unknown = { error: "invalid_command" };
  if (command.success) {
    try {
      const upstream = await sendSupportCommand(req, command.data);
      status = upstream.status;
      const payload: unknown = await upstream.json();
      result = upstream.ok
        ? supportResults[command.data.action].parse(payload)
        : payload;
    } catch {
      status = 502;
      result = { error: "unavailable" };
    }
  }
  res
    .writeHead(status, {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff",
    })
    .end(JSON.stringify(result));
}

export const recoveryConfirmPath = "/api/v1/auth/recovery/confirm";

export async function proxyRecoveryConfirmation(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const body = await readPostBody(req, res);
  if (body === undefined) {
    req.resume();
    return;
  }
  let status: number;
  let result: unknown;
  try {
    const upstream = await fetch(
      new URL(recoveryConfirmPath, process.env.API_URL),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(command.action === "read" ? 20000 : 5000),
      },
    );
    status = upstream.status;
    const payload: unknown = await upstream.json();
    result = upstream.ok ? supportResults.recover.parse(payload) : payload;
  } catch {
    status = 502;
    result = { error: "unavailable" };
  }
  res
    .writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    })
    .end(JSON.stringify(result));
}
