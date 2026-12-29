import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorCall,
  type AuthorCall,
} from "../../../../packages/contracts/author-api.js";
import { requiredPermissions } from "../../../../packages/contracts/author-permissions.js";
import {
  permission,
  type Permission,
} from "../../../../packages/contracts/author-permissions.js";
import {
  installation,
  grants,
  invocationBytes,
  invokePath,
  type Installation,
} from "../../../../packages/contracts/author-connections.js";
import {
  clubPlansHeader,
  clubPlansKnown,
} from "../../../../packages/contracts/commerce.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { remoteFingerprint } from "../../../../packages/contracts/author-fingerprint.js";
import { isAuthor } from "../identity/index.js";
import {
  configuredService,
  localService,
  localConnectionAllowed,
  unavailable,
} from "./profiles.js";
import {
  disconnectLocal,
  readConnection,
  profileByFingerprint,
  historyFor,
  revokeProfile,
  startCall,
  finishCall,
} from "./adapters/database.js";

type Agent = {
  accountId: string;
  connectionId: string;
  fingerprint: string;
  service: Installation | ReturnType<typeof localService>;
  grants: Permission[];
};
// Authority is attached only to a freshly constructed internal request. It cannot
// be supplied through cookies, an HTTP header or the tool arguments.
const agents = new WeakMap<Headers, Agent>();
export const assignedAgent = (headers: Headers) => agents.get(headers);
export type Dispatch = (
  call: AuthorCall,
  authorize: (request: Request) => Request,
  /** The terms of the club the client can read, by `clubPlansFor`. */
  plansKnown: number,
) => Promise<Response>;
const remoteBody = installation.extend({ call: authorCall });
function failure(status: number, error: string) {
  return Response.json({ error }, { status });
}
async function authenticate(
  request: Request,
  remote: boolean,
): Promise<Agent | undefined> {
  if (request.headers.has("cookie")) return;
  const auth = request.headers.get("authorization") ?? "";
  const endpoint = configuredService();
  if (remote) {
    const token = /^Bearer remote-([A-Za-z0-9_-]{43})$/.exec(auth)?.[1];
    if (!endpoint || !token) return;
    const fingerprint = await remoteFingerprint(endpoint, token);
    const row = await profileByFingerprint(endpoint, fingerprint);
    if (!row) return;
    return {
      accountId: row.account_id,
      connectionId: row.connection_id,
      service: endpoint,
      fingerprint,
      grants: grants.parse(row.permissions),
    };
  }
  return localAgent(auth);
}
export async function localAgent(auth: string): Promise<Agent | undefined> {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(auth)?.[1];
  if (!token || !localConnectionAllowed()) return;
  const fingerprint = createHash("sha256").update(token).digest("hex");
  const row = await readConnection(fingerprint);
  if (!row) return;
  return {
    accountId: row.account_id,
    connectionId: row.connection_id,
    service: localService(),
    fingerprint,
    grants: permission.options,
  };
}
async function execute(
  agent: Agent,
  call: AuthorCall,
  dispatch: Dispatch,
  plansKnown: number,
) {
  const { accountId, connectionId, service } = agent;
  if (!(await isAuthor(accountId))) return failure(403, "author_required");
  if (!requiredPermissions(call).every((p) => agent.grants.includes(p)))
    return failure(403, "permission_required");
  if (call.tool === "author_context")
    return Response.json({
      accountId,
      connected: true,
      installation: service.installation,
    });
  if (call.tool === "settings") {
    const cmd = call.command;
    if (cmd.action === "connection")
      return Response.json({ ...service, connectionId, grants: agent.grants });
    if (cmd.action === "history")
      return Response.json({ history: await historyFor(accountId, service) });
    if (cmd.action === "disconnect") {
      if (connectionId !== cmd.connectionId)
        return failure(409, "connection_changed");
      const removed =
        service.environment === "local"
          ? await disconnectLocal(accountId, connectionId)
          : await revokeProfile(accountId, service, connectionId);
      return removed
        ? Response.json({ ok: true })
        : failure(409, "connection_changed");
    }
  }
  if (
    service.environment === "live" &&
    call.tool === "checks" &&
    call.command.action !== "diagnostics"
  )
    return unavailable();
  return dispatch(
    call,
    (request) => {
      agents.set(request.headers, agent);
      return request;
    },
    plansKnown,
  );
}
function name(call: AuthorCall) {
  if (call.tool === "author_context") return "read";
  if (call.tool === "programme" && call.command.action === "live")
    return "live." + call.command.command.action;
  return call.command.action;
}
export async function invoke(request: Request, dispatch: Dispatch) {
  const remote = new URL(request.url).pathname === invokePath;
  if (request.method !== "POST" || (remote && !configuredService()))
    return unavailable();
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return failure(415, "json_required");
  if (request.headers.has("cookie") || !request.headers.has("authorization"))
    return failure(401, "sign_in_required");
  const body = await readJson(request, invocationBytes);
  const agent = await authenticate(request, remote);
  if (!agent) return failure(401, "sign_in_required");
  const parsed = remote
    ? remoteBody.safeParse(body)
    : z.strictObject({ call: authorCall }).safeParse(body);
  if (!parsed.success) return failure(400, "invalid_command");
  const { call } = parsed.data;
  if (
    "environment" in parsed.data &&
    "installation" in parsed.data &&
    (parsed.data.environment !== agent.service.environment ||
      parsed.data.installation !== agent.service.installation)
  )
    return failure(403, "different_installation");
  const id = await startCall(
    agent.accountId,
    agent.connectionId,
    agent.service,
    call.tool,
    name(call),
  );
  let status = 503;
  try {
    // A client that says nothing is of a release that could read all but three months.
    const plansKnown = clubPlansKnown(
      "2",
      request.headers.get(clubPlansHeader),
    );
    const reply = await execute(agent, call, dispatch, plansKnown);
    status = reply.status;
    return reply;
  } finally {
    await finishCall(id, status);
  }
}
