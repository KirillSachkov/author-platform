import type { AuthorCall } from "../../packages/contracts/author-api.js";
import {
  parseAuthorReply,
  authorCallTimeout,
} from "../../packages/contracts/author-reply.js";
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { z } from "zod";
import { installationId } from "../../packages/contracts/delegation.js";

const exec = promisify(execFile);
const readyStand = z.object({
  owned: z.literal(true),
  health: z.literal("ready"),
  project: installationId,
  worktree: z.string(),
});
export async function invokeFromStand(
  project: string,
  token: string,
  call: AuthorCall,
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
    ["exec", "-i", id, "node", "dist/apps/server/delegated-read.js"],
    { timeout: authorCallTimeout(call) + 3000, maxBuffer: 32 * 1024 * 1024 },
  );
  request.child.stdin?.on("error", () => {
    /* exec reports a stopped container */
  });
  request.child.stdin?.end(JSON.stringify({ token, call }));
  return parseAuthorReply(call, JSON.parse((await request).stdout));
}
