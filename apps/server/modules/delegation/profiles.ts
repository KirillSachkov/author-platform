import {
  installation,
  profileChange,
  profilesView,
} from "../../../../packages/contracts/author-connections.js";
import { installationId } from "../../../../packages/contracts/delegation.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { whileSignedIn } from "../identity/index.js";
import {
  readFingerprint,
  historyFor,
  profilesFor,
  registerProfile,
  revokeProfile,
} from "./adapters/database.js";

export function configuredService() {
  if (process.env.SCENARIO_CHILD) return;
  return installation.safeParse({
    environment: process.env.AUTHOR_AGENT_ENVIRONMENT,
    installation: process.env.AUTHOR_AGENT_INSTALLATION,
  }).data;
}
export function localConnectionAllowed() {
  return (
    process.env.AUTHOR_AGENT_ENVIRONMENT !== "live" &&
    !process.env.SCENARIO_CHILD &&
    installationId.safeParse(process.env.STAND_PROJECT).success
  );
}
export function localService() {
  return {
    installation: installationId.parse(process.env.STAND_PROJECT),
    environment: "local" as const,
  };
}
export function unavailable() {
  return Response.json({ error: "not_found" }, { status: 404 });
}
export async function profiles(request: Request, accountId: string) {
  const endpoint = configuredService();
  if (!endpoint && !localConnectionAllowed()) return unavailable();
  if (request.method === "POST") {
    if (!endpoint) return unavailable();
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return Response.json({ error: "json_required" }, { status: 415 });
    const parsed = profileChange.safeParse(await readJson(request));
    if (!parsed.success)
      return Response.json({ error: "invalid_request" }, { status: 400 });
    const input = parsed.data;
    if (
      input.accountId !== accountId ||
      input.environment !== endpoint.environment ||
      input.installation !== endpoint.installation
    )
      return Response.json(
        { error: "different_installation" },
        { status: 409 },
      );
    const registered =
      input.action === "register" &&
      (await whileSignedIn(request.headers, (query) =>
        registerProfile(
          query,
          accountId,
          endpoint,
          input.fingerprint,
          input.grants,
        ),
      ));
    if (registered === null)
      return Response.json({ error: "sign_in_required" }, { status: 401 });
    const applied =
      input.action === "register"
        ? registered && registered.result
        : await revokeProfile(accountId, endpoint, input.connectionId);
    if (!applied)
      return Response.json({ error: "connection_changed" }, { status: 409 });
  } else if (request.method !== "GET") return unavailable();
  const local = localConnectionAllowed();
  const sources = [
    ...(endpoint ? [endpoint] : []),
    ...(local ? [localService()] : []),
  ];
  const history = (
    await Promise.all(sources.map((s) => historyFor(accountId, s)))
  )
    .flat()
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 100);
  return Response.json(
    profilesView.parse({
      accountId,
      endpoint: endpoint ?? null,
      profiles: endpoint ? await profilesFor(accountId, endpoint) : [],
      history,
      localConnected: local && !!(await readFingerprint(accountId)),
    }),
  );
}
