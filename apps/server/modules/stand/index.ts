import { standSample } from "../../../../packages/contracts/stand.js";
import { readTitle } from "./adapters/database.js";

export async function getStandSample() {
  return standSample.parse({
    version: 1,
    revision: process.env.REVISION,
    sample: await readTitle(),
  });
}

export { serveScenario } from "./scenarios.js";
export { handleDiagnostics } from "./diagnostics.js";
export { handleReports } from "./reports.js";
export { handleLocalRole } from "./local-roles.js";
