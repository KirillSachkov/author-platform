import {
  environment,
  installation,
  remoteOrigin,
} from "../../packages/contracts/author-connections.js";
import { remoteFingerprint } from "../../packages/contracts/author-fingerprint.js";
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
  renameSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";

import { installationId } from "../../packages/contracts/delegation.js";
function location(create: boolean, name: string) {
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
  return join(dir, name);
}
const config = z.strictObject({
  project: installationId,
  worktree: z.string(),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
function readPrivate(name: string): unknown {
  const fd = openSync(
    location(false, name),
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      info.nlink !== 1 ||
      info.size > 4096
    )
      throw new Error("private file required");
    return JSON.parse(readFileSync(fd, "utf8")) as unknown;
  } finally {
    closeSync(fd);
  }
}
function createPrivate(name: string, fields: object) {
  try {
    writeFileSync(
      location(true, name),
      JSON.stringify({
        ...fields,
        worktree: realpathSync("."),
        token: randomBytes(32).toString("base64url"),
      }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
}
function checkDirectory<T extends { worktree: string }>(record: T) {
  if (record.worktree !== realpathSync("."))
    throw new Error("different worktree");
  return record;
}
export function readConnection() {
  return checkDirectory(config.parse(readPrivate("connection.json")));
}
export function setup(value: string) {
  const project = installationId.parse(value);
  createPrivate("connection.json", { project });
  const connection = readConnection();
  if (connection.project !== project) throw new Error("different installation");
  return createHash("sha256").update(connection.token).digest("hex");
}

const remote = installation.extend({
  origin: remoteOrigin,
  worktree: config.shape.worktree,
  token: config.shape.token,
});
export type RemoteConnection = z.infer<typeof remote>;
function remoteFile(value: string) {
  return "connection-" + environment.parse(value) + ".json";
}
export function readRemote(profile: string) {
  const record = checkDirectory(remote.parse(readPrivate(remoteFile(profile))));
  if (record.environment !== profile) throw new Error("different environment");
  return record;
}
export function setupRemote(
  value: string,
  origin: string,
  id: string,
  rotate = false,
) {
  const target = installation.parse({ environment: value, installation: id });
  const name = remoteFile(value);
  const fields = { ...target, origin: remoteOrigin.parse(origin) };
  if (!rotate) createPrivate(name, fields);
  let record = readRemote(value);
  if (record.origin !== origin || record.installation !== target.installation)
    throw new Error("different installation");
  if (rotate) {
    const next = location(false, name + ".new");
    writeFileSync(
      next,
      JSON.stringify({
        ...fields,
        worktree: record.worktree,
        token: randomBytes(32).toString("base64url"),
      }),
      { mode: 0o600, flag: "wx" },
    );
    try {
      if (readRemote(value).token !== record.token)
        throw new Error("changed credential");
      renameSync(next, location(false, name));
    } catch (error) {
      unlinkSync(next);
      throw error;
    }
    record = readRemote(value);
  }
  return remoteFingerprint(target, record.token);
}
