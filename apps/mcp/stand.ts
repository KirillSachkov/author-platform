import {
  guideReply,
  type GuideCommand,
} from "../../packages/contracts/club-guides.js";
import type { SupportCommand } from "../../packages/contracts/support.js";
import {
  parseFunnelReply,
  type FunnelCommand,
} from "../../packages/contracts/funnels.js";
import {
  parseCommandReply,
  delegatedRequestTimeout,
} from "../../packages/contracts/command-reply.js";
import type { ProgrammeCommand } from "../../packages/contracts/programmes.js";
import type { MaterialCommand } from "../../packages/contracts/materials.js";
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { z } from "zod";
import {
  authorContext,
  installationId,
} from "../../packages/contracts/delegation.js";

const exec = promisify(execFile);
const readyStand = z.object({
  owned: z.literal(true),
  health: z.literal("ready"),
  project: installationId,
  worktree: z.string(),
});
const response = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal(200), view: authorContext }),
  z.strictObject({ status: z.union([z.literal(401), z.literal(403)]) }),
]);

async function exchange(
  project: string,
  input: string,
  operation?: "programme" | "material" | "support" | "funnel" | "club",
  action?: string,
) {
  const mode = project.startsWith("lp-") ? ["--light"] : [];
  const status = await exec("./stand", ["status", ...mode], { timeout: 15000 });
  const stand = readyStand.parse(JSON.parse(status.stdout));
  if (stand.project !== project || stand.worktree !== realpathSync("."))
    throw new Error("different installation");
  const containers = await exec(
    "docker",
    [
      "ps",
      "--no-trunc",
      "--filter",
      "label=com.docker.compose.project=" + project,
      "--filter",
      "label=com.docker.compose.service=api",
      "--format",
      "{{.ID}}",
    ],
    { timeout: 5000 },
  );
  const id = containers.stdout.trim();
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error("API unavailable");

  // An immutable container ID cannot be reassigned when a host port is recycled.
  const request = exec(
    "docker",
    [
      "exec",
      "-i",
      id,
      "node",
      "dist/apps/server/delegated-read.js",
      ...(operation ? [operation] : []),
    ],
    {
      timeout: Math.max(
        operation === "material" ? 25000 : 8000,
        delegatedRequestTimeout(action, operation) + 3000,
      ),
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  request.child.stdin?.on("error", () => {
    /* exec reports a stopped container */
  });
  request.child.stdin?.end(input);
  return JSON.parse((await request).stdout) as unknown;
}

export async function readFromStand(project: string, token: string) {
  return response.parse(await exchange(project, token));
}
export async function draftFromStand(
  project: string,
  token: string,
  command: MaterialCommand | ProgrammeCommand | SupportCommand,
  operation: "programme" | "material" | "support" = "material",
) {
  return parseCommandReply(
    operation,
    command,
    await exchange(
      project,
      JSON.stringify({ token, command }),
      operation,
      command.action,
    ),
  );
}

export async function funnelFromStand(
  project: string,
  token: string,
  command: FunnelCommand,
) {
  return parseFunnelReply(
    command,
    await exchange(project, JSON.stringify({ token, command }), "funnel"),
  );
}

export async function clubFromStand(
  project: string,
  token: string,
  command: GuideCommand,
) {
  return guideReply.parse(
    await exchange(project, JSON.stringify({ token, command }), "club"),
  );
}
