import {
  localRole,
  localRolesEnabled,
} from "../../../../packages/contracts/local-roles.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { grantStandLearner } from "../access/index.js";
import { publishedProgrammeIds } from "../catalogue/index.js";
import { localAccount, switchLocalRole } from "../identity/index.js";
import { prepareLocalState } from "./local-states.js";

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
  const { role } = input.data;
  if (role === "guest") return switchLocalRole(request.headers, undefined);
  const account = await (role === "buyer" || role === "author"
    ? localAccount(role)
    : prepareLocalState(role));
  if (account === "no_course")
    return Response.json({ error: "no_published_course" }, { status: 409 });
  if (!account)
    return Response.json(
      { error: "demo_account_unavailable" },
      { status: 409 },
    );
  // The learner sees the stand's own catalogue, including courses published
  // since the previous switch.
  if (role === "buyer")
    await grantStandLearner(account, await publishedProgrammeIds());
  return switchLocalRole(request.headers, account);
}
