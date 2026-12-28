import type { ServerResponse } from "node:http";
import {
  crmPath,
  crmViews,
  type CrmCommand,
  type CrmView,
} from "../../packages/contracts/crm.js";
import { sendClosed } from "./admin-shell.js";

/** The report, or the status of a refusal. */
export async function readCrm<C extends CrmCommand>(
  cookie: string | undefined,
  command: C,
): Promise<CrmView<C["action"]> | number> {
  try {
    const reply = await fetch(new URL(crmPath, process.env.API_URL), {
      method: "POST",
      headers: { cookie: cookie ?? "", "Content-Type": "application/json" },
      body: JSON.stringify(command),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!reply.ok) return reply.status;
    return crmViews[command.action].parse(await reply.json()) as CrmView<
      C["action"]
    >;
  } catch {
    return 503;
  }
}
export function refuse(res: ServerResponse, status: number) {
  sendClosed(res, status === 401 || status === 403 ? status : 503);
}
