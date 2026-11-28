import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { z } from "zod";

function origin(value: string) {
  const url = new URL(value);
  if (
    url.origin !== value ||
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1"
  )
    throw new Error("local origin required");
  return value;
}
function location(create: boolean) {
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  if (!isAbsolute(base))
    throw new Error("absolute configuration directory required");
  if (create) mkdirSync(base, { recursive: true, mode: 0o700 });
  const dir = join(realpathSync(base), "author-platform");
  const repo = realpathSync(".");
  const within = relative(repo, dir);
  if (!(within === ".." || within.startsWith("../")))
    throw new Error("private directory required");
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
  origin: z.string().transform(origin),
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
    return config.parse(JSON.parse(readFileSync(fd, "utf8")));
  } finally {
    closeSync(fd);
  }
}
export function setup(value: string) {
  const endpoint = origin(value);
  const path = location(true);
  try {
    writeFileSync(
      path,
      JSON.stringify({
        origin: endpoint,
        token: randomBytes(32).toString("base64url"),
      }),
      { flag: "wx", mode: 0o600 },
    );
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "EEXIST"))
      throw err;
  }
  const connection = readConnection();
  if (connection.origin !== endpoint) throw new Error("different installation");
  return createHash("sha256").update(connection.token).digest("hex");
}
