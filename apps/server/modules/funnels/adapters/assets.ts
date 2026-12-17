import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolClient } from "pg";
import {
  messageAsset,
  mediaBytes,
  type MessageAsset,
  type MessageCommand,
} from "../../../../../packages/contracts/communications.js";

const root = join(
  process.env.MATERIAL_OBJECT_ROOT ?? "/var/lib/material-objects",
  "telegram",
);
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
type Client = Pick<PoolClient, "query">;
function contentType(data: Buffer): MessageAsset["mime"] {
  if (data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  if (data.length >= 16 && data.toString("latin1", 4, 8) === "ftyp")
    return "video/mp4";
  if (data.toString("latin1", 0, 5) === "%PDF-") return "application/pdf";
  if (!data.includes(0) && Buffer.from(data.toString("utf8")).equals(data))
    return "text/plain";
  return "application/octet-stream";
}

export async function uploadMedia(
  db: PoolClient,
  bot: string,
  command: Extract<MessageCommand, { action: "uploadMedia" }>,
) {
  const data = Buffer.from(command.data, "base64");
  if (
    !data.length ||
    data.length > mediaBytes ||
    data.toString("base64") !== command.data
  )
    return;
  const candidate = messageAsset.safeParse({
    id: randomUUID(),
    name: command.name,
    kind: command.kind,
    bytes: data.length,
    mime: contentType(data),
    sha256: hash(data),
  });
  if (!candidate.success) return;
  const asset = candidate.data;
  const duplicate = (
    await db.query<{ data: unknown }>(
      `SELECT data FROM funnels.asset WHERE bot=$1 AND data->>'sha256'=$2 AND data->>'kind'=$3 AND data->>'name'=$4`,
      [bot, asset.sha256, asset.kind, asset.name],
    )
  ).rows[0];
  if (duplicate) {
    const stored = messageAsset.parse(duplicate.data);
    return (await verifiedBytes(stored)) ? stored : undefined;
  }
  await mkdir(root, { mode: 0o700, recursive: true });
  await writeFile(join(root, asset.id), data, { mode: 0o600, flag: "wx" });
  await db.query("INSERT INTO funnels.asset(id,bot,data) VALUES ($1,$2,$3)", [
    asset.id,
    bot,
    JSON.stringify(asset),
  ]);
  return asset;
}

async function verifiedBytes(asset: MessageAsset) {
  try {
    const bytes = await readFile(join(root, asset.id));
    return bytes.length === asset.bytes && hash(bytes) === asset.sha256
      ? bytes
      : null;
  } catch {
    return null;
  }
}

export async function readMedia(
  db: Client,
  bot: string,
  id: string,
  delivery?: string,
) {
  const row = (
    await db.query<{ data: unknown }>(
      `SELECT data FROM funnels.asset WHERE bot=$1 AND id=$2
 AND ($3::uuid IS NULL OR EXISTS (SELECT FROM funnels.delivery d WHERE d.bot=$1 AND d.id=$3 AND d.state='sending'
   AND NOT d.dispatch_started AND d.body->'media' @> jsonb_build_array(funnels.asset.data)))`,
      [bot, id, delivery ?? null],
    )
  ).rows[0];
  if (!row) return;
  const asset = messageAsset.parse(row.data);
  const data = await verifiedBytes(asset);
  if (data) return { asset, data };
  return;
}

export async function validAssets(
  db: Client,
  bot: string,
  media: MessageAsset[],
) {
  if (!media.length) return true;
  const check = await db.query(
    `SELECT FROM jsonb_array_elements($2::jsonb) item WHERE NOT EXISTS (
   SELECT FROM funnels.asset WHERE bot=$1 AND id=(item->>'id')::uuid AND data=item
 ) LIMIT 1`,
    [bot, JSON.stringify(media)],
  );
  if (check.rowCount) return false;
  const seen = new Set<string>();
  for (const asset of media) {
    if (seen.has(asset.id)) continue;
    if (!(await verifiedBytes(asset))) return false;
    seen.add(asset.id);
  }
  return true;
}
