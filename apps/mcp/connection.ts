import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";

import { installationId } from "../../packages/contracts/delegation.js";
function location(create: boolean) {
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  if (!isAbsolute(base))
    throw new Error("absolute configuration directory required");
  if (create) mkdirSync(base, { recursive: true, mode: 0o700 });
  const dir = join(realpathSync(base), "author-platform");
  for (
    let ancestor = dir;
    ancestor !== dirname(ancestor);
    ancestor = dirname(ancestor)
  ) {
    if (existsSync(join(ancestor, ".git")))
      throw new Error("private directory required");
  }
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = statSync(dir);
  if (
    realpathSync(dir) !== dir ||
    (stat.mode & 0o077) !== 0 ||
    stat.uid !== process.getuid?.()
  )
    throw new Error("private directory required");
  return join(dir, "connection.json");
}
const config = z.strictObject({
  project: installationId,
  worktree: z.string(),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export function readConnection() {
  const fd = openSync(
    location(false),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0
    )
      throw new Error("private file required");
    const connection = config.parse(JSON.parse(readFileSync(fd, "utf8")));
    if (connection.worktree !== realpathSync("."))
      throw new Error("different worktree");
    return connection;
  } finally {
    closeSync(fd);
  }
}
export function setup(value: string) {
  const project = installationId.parse(value);
  const path = location(true);
  try {
    writeFileSync(
      path,
      JSON.stringify({
        project,
        worktree: realpathSync("."),
        token: randomBytes(32).toString("base64url"),
      }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "EEXIST"))
      throw err;
  }
  const connection = readConnection();
  if (connection.project !== project) throw new Error("different installation");
  return createHash("sha256").update(connection.token).digest("hex");
}
