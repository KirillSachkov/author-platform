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

export async function readFromStand(project: string, token: string) {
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
    ["exec", "-i", id, "node", "dist/apps/server/delegated-read.js"],
    { timeout: 8000, maxBuffer: 8192 },
  );
  request.child.stdin?.on("error", () => {
    /* exec reports a stopped container */
  });
  request.child.stdin?.end(token);
  return response.parse(JSON.parse((await request).stdout));
}
