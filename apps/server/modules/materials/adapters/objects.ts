import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, writeFile, stat } from "node:fs/promises";
import { Readable } from "node:stream";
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
export function objectPath(material: string, id: string) {
  return join(root, material, id);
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
      await stat(objectPath(material, id), { throwIfNoEntry: false })
    )?.isFile() ?? false
  );
}
export async function objectSize(material: string, id: string) {
  const info = await stat(objectPath(material, id), { throwIfNoEntry: false });
  return info?.size ?? null;
}
// A lesson may carry a file of many megabytes. Several readers at once must not
// hold whole copies of it in the memory of the process.
export async function openObject(material: string, id: string) {
  const path = objectPath(material, id);
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const head = Buffer.alloc(Math.min(size, 2048));
    await file.read(head, 0, head.length, 0);
    return {
      size,
      type: imageType(head),
      path,
    };
  } finally {
    await file.close();
  }
}
export function streamFile(path: string) {
  return Readable.toWeb(createReadStream(path)) as ReadableStream;
}
export function readObject(material: string, id: string) {
  return readFile(objectPath(material, id));
}
