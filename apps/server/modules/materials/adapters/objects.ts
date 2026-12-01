import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";

// The API alone mounts the private object directory. All keys are generated UUIDs.
const root = process.env.MATERIAL_OBJECT_ROOT ?? "/var/lib/material-objects";
export function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (
    /^\uFEFF?\s*(?:<\?xml\s[^?<>]*\?>\s*)?<svg\s[^>]*xmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(
      bytes.toString("utf8", 0, 2048),
    )
  )
    return "image/svg+xml";
  return undefined;
}
export async function storeObject(material: string, data: Buffer) {
  const assetId = randomUUID();
  await mkdir(join(root, material), { recursive: true, mode: 0o700 });
  await writeFile(join(root, material, assetId), data, {
    flag: "wx",
    mode: 0o600,
  });
  return assetId;
}
export async function objectExists(material: string, id: string) {
  return (
    (
      await stat(join(root, material, id), { throwIfNoEntry: false })
    )?.isFile() ?? false
  );
}
export async function objectSize(material: string, id: string) {
  const info = await stat(join(root, material, id), { throwIfNoEntry: false });
  return info?.size ?? null;
}
export function readObject(material: string, id: string) {
  return readFile(join(root, material, id));
}
