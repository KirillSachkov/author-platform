import { createHash } from "node:crypto";
import {
  installationId,
  connectEnvironment,
  contextPath,
  connectPath,
  revokePath,
} from "../../../../packages/contracts/delegation.js";
import { signOut as emptyRequest } from "../../../../packages/contracts/identity.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { isAuthor, requireAuthor } from "../identity/index.js";
import {
  connect,
  connectionActive,
  readConnection,
  readFingerprint,
  revoke,
} from "./adapters/database.js";

function denied(status: number) {
  return Response.json(
    { error: status === 401 ? "sign_in_required" : "author_required" },
    { status },
  );
}

async function context(accountId: string, requiredFingerprint?: string) {
  const fingerprint = await readFingerprint(accountId);
  if (requiredFingerprint && requiredFingerprint !== fingerprint)
    return denied(401);
  return Response.json({
    accountId,
    installation: installationId.parse(process.env.STAND_PROJECT),
    connected: fingerprint !== undefined,
  });
}

export async function authorizeAuthor(headers: Headers) {
  const authorization = headers.get("authorization");
  if (authorization === null) {
    const decision = await requireAuthor(headers);
    return decision.ok
      ? { accountId: decision.account.accountId }
      : denied(decision.status);
  }
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)?.[1];
  if (!token) return denied(401);
  const fingerprint = createHash("sha256").update(token).digest("hex");
  const connection = await readConnection(fingerprint);
  if (!connection) return denied(401);
  const accountId = connection.account_id;
  if (!(await isAuthor(accountId))) return denied(403);
  return { accountId, fingerprint, connectionId: connection.connection_id };
}

export async function handleDelegation(request: Request) {
  const path = new URL(request.url).pathname;
  const reading = path === contextPath && request.method === "GET";
  if (request.headers.has("authorization") && !reading) return denied(403);
  const decision = await authorizeAuthor(request.headers);
  if (decision instanceof Response) return decision;
  const { accountId } = decision;
  if (reading) return context(accountId, decision.fingerprint);
  if (request.method !== "POST" || ![connectPath, revokePath].includes(path))
    return Response.json({ error: "not_found" }, { status: 404 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return Response.json({ error: "json_required" }, { status: 415 });
  const body = await readJson(request);
  if (path === revokePath && emptyRequest.safeParse(body).success) {
    await revoke(accountId);
  } else {
    const parsed = connectEnvironment.safeParse(body);
    if (path !== connectPath || !parsed.success)
      return Response.json({ error: "invalid_request" }, { status: 400 });
    if (!(await connect(accountId, parsed.data.fingerprint)))
      return Response.json({ error: "already_connected" }, { status: 409 });
  }
  return Response.json({ ok: true });
}

export async function delegationActive(account: string, connectionId: string) {
  return (
    (await connectionActive(account, connectionId)) && (await isAuthor(account))
  );
}
