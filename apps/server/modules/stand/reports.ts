import {
  report,
  checkRegistry,
  storedReports,
} from "../../../../packages/contracts/check-reports.js";
import { readdir } from "node:fs/promises";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import { recordReport, checkReports } from "./adapters/database.js";

function reportsEnabled() {
  return (
    process.env.PLATFORM_VERIFICATION === "local" && !process.env.SCENARIO_CHILD
  );
}

export async function handleReports(request: Request) {
  if (!reportsEnabled()) return new Response(null, { status: 404 });
  const owner = await authorizeAuthor(request.headers);
  if (owner instanceof Response) return owner;
  if (request.method === "GET")
    return Response.json(storedReports.parse(await checkReports()));
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const parsed = report.safeParse(await readJson(request, 32768));
  if (
    !parsed.success ||
    !(await readdir(checkRegistry)).includes(`${parsed.data.issue}.json`)
  )
    return Response.json({ error: "invalid_report" }, { status: 400 });
  if (parsed.data.channel === "owner" && owner.fingerprint)
    return Response.json({ error: "owner_session_required" }, { status: 403 });
  if (parsed.data.revision !== process.env.REVISION)
    return Response.json({ error: "stale_revision" }, { status: 409 });
  if (!(await recordReport(parsed.data)))
    return Response.json({ error: "command_conflict" }, { status: 409 });
  return Response.json({ ok: true });
}
