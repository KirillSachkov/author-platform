import { createHash } from "node:crypto";
import { z } from "zod";

import { auth, deliverCode } from "./adapters/better-auth.js";
import {
  configureAuthor as changeGrant,
  isAuthor as hasGrant,
  reserveDelivery,
} from "./adapters/database.js";
export function isAuthor(accountId: string) {
  return hasGrant(accountId);
}
export function configureAuthor(action: "grant" | "revoke", email: string) {
  return changeGrant(action, z.email().parse(email.trim().toLowerCase()));
}
export async function resolveAccount(headers: Headers) {
  if (!headers.get("cookie")) return null;
  const session = await auth().api.getSession({ headers });
  if (!session?.user.emailVerified) return null;
  const { id: accountId, email } = session.user;
  return {
    accountId,
    email,
    role: (await isAuthor(accountId))
      ? ("author" as const)
      : ("buyer" as const),
  };
}
export async function requireAuthor(headers: Headers) {
  const account = await resolveAccount(headers);
  if (!account) return { ok: false as const, status: 401 as const };
  if (account.role !== "author")
    return { ok: false as const, status: 403 as const };
  return { ok: true as const, account };
}

const address = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
function error(status: number, error: string) {
  return Response.json({ error }, { status });
}
export async function handleIdentity(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/v1/author") {
    const decision = await requireAuthor(request.headers);
    return decision.ok
      ? Response.json(decision.account)
      : error(
          decision.status,
          decision.status === 401 ? "sign_in_required" : "author_required",
        );
  }
  if (request.method === "GET" && path === "/api/v1/account") {
    const account = await resolveAccount(request.headers);
    return account ? Response.json(account) : error(401, "sign_in_required");
  }
  if (request.method !== "POST" || !path.startsWith("/api/v1/auth/"))
    return error(404, "not_found");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "json_required");
  const body = await readJson(request);
  if (path === "/api/v1/auth/request-code") {
    const parsed = address.safeParse(body);
    if (!parsed.success) return error(400, "invalid_address");
    const { email } = parsed.data;
    if (
      !(await reserveDelivery(createHash("sha256").update(email).digest("hex")))
    )
      return error(429, "too_many_requests");
    const otp = await auth().api.createVerificationOTP({
      body: { email, type: "sign-in" },
    });
    try {
      await deliverCode({ email, otp });
      return Response.json({ ok: true });
    } catch {
      return error(503, "mail_unavailable");
    }
  }
  if (path === "/api/v1/auth/sign-in") {
    const parsed = address
      .extend({ code: z.string().regex(/^\d{6}$/) })
      .safeParse(body);
    if (!parsed.success) return error(400, "invalid_code");
    const response = await auth().api.signInEmailOTP({
      body: { email: parsed.data.email, otp: parsed.data.code },
      asResponse: true,
    });
    if (!response.ok)
      return response.status >= 500
        ? error(503, "unavailable")
        : error(400, "invalid_code");
    return cookieResponse(response);
  }
  if (path === "/api/v1/auth/sign-out") {
    if (!z.strictObject({}).safeParse(body).success)
      return error(400, "invalid_request");
    const response = await auth().api.signOut({
      headers: request.headers,
      asResponse: true,
    });
    if (!response.ok || (await resolveAccount(request.headers)))
      return error(503, "unavailable");
    return cookieResponse(response);
  }
  return error(404, "not_found");
}
async function readJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 4096) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(part.value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}
function cookieResponse(response: Response) {
  const headers = new Headers();
  for (const cookie of response.headers.getSetCookie())
    headers.append("set-cookie", cookie);
  return Response.json({ ok: true }, { headers });
}
