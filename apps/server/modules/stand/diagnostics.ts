import { readFile } from "node:fs/promises";
import {
  report,
  diagnostics,
} from "../../../../packages/contracts/diagnostics.js";
import { authorizeAuthor } from "../delegation/index.js";

async function latestReport() {
  try {
    return report.parse(
      JSON.parse(await readFile("/tmp/platform-reliability.json", "utf8")),
    );
  } catch {
    return null;
  }
}

export async function handleDiagnostics(request: Request) {
  if (request.method !== "GET")
    return Response.json({ error: "read_only" }, { status: 405 });
  const auth = await authorizeAuthor(request.headers);
  if (auth instanceof Response) return auth;
  const revision = process.env.REVISION;
  const current = await latestReport();
  const age = current ? Date.now() - Date.parse(current.checkedAt) : Infinity;
  const state = !current
    ? "missing"
    : current.revision === revision && age >= 0 && age <= 180000
      ? "current"
      : "stale";
  return Response.json(diagnostics.parse({ revision, state, report: current }));
}
