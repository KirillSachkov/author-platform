import {
  localRole,
  localRolesEnabled,
} from "../../../../packages/contracts/local-roles.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { switchLocalRole } from "../identity/index.js";
import { prepareLayout } from "./adapters/layout.js";

export async function handleLocalRole(request: Request) {
  if (
    !localRolesEnabled() ||
    process.env.PLATFORM_SCENARIOS !== "local" ||
    request.method !== "POST" ||
    request.headers.get("x-stand-role-key") !== process.env.STAND_ROLE_KEY
  )
    return Response.json({ error: "not_found" }, { status: 404 });
  const input = localRole.safeParse(await readJson(request));
  if (!input.success)
    return Response.json({ error: "invalid_role" }, { status: 400 });
  if (input.data.role === "buyer") await prepareLayout();
  return switchLocalRole(request.headers, input.data.role);
}
