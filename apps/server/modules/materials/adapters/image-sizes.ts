import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImageWidth } from "../../../../../packages/contracts/materials.js";
import { objectPath } from "./objects.js";

// Smaller copies are made on the first request and can be made again at any time. They
// stay outside the object directory, which every backup copies and every restore counts.
// Objects never change under their key, so a copy never becomes outdated.
const folder = join(tmpdir(), "lesson-image-sizes");
const maxPixels = 40_000_000;
const light = 40 * 1024;
const converting = 2;
const maxWaiting = 32;

let running = 0;
const waiting: (() => void)[] = [];
const making = new Map<string, Promise<SizedImage | null>>();

export interface SizedImage {
  path: string;
  size: number;
}

async function turn<T>(work: () => Promise<T>) {
  if (running >= converting) {
    if (waiting.length >= maxWaiting) throw new Error("Too many conversions");
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running++;
  try {
    return await work();
  } finally {
    // The place goes straight to the next one, so the count stays the same.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

// An animated PNG looks like an ordinary one to the converter, which keeps one frame.
function moves(data: Buffer) {
  const animation = data.indexOf("acTL");
  return animation > 0 && animation < data.indexOf("IDAT");
}

async function convert(data: Buffer, width: ImageWidth) {
  if (data.length <= light || moves(data)) return null;
  const { default: sharp } = await import("sharp");
  sharp.cache(false);
  sharp.concurrency(1);
  try {
    const image = sharp(data, { limitInputPixels: maxPixels });
    if (((await image.metadata()).pages ?? 1) > 1) return null;
    const small = await image
      .autoOrient()
      .resize({ width, withoutEnlargement: true })
      .keepIccProfile()
      .webp({ quality: 85, smartSubsample: true })
      .toBuffer();
    return small.length < data.length ? small : null;
  } catch {
    // A damaged or enormous picture is the same next time: the reader gets the original.
    return null;
  }
}

async function make(material: string, id: string, width: ImageWidth) {
  const path = join(folder, `${id}-${width}`);
  const ready = await stat(path).catch(() => null);
  // An empty copy remembers that the original is the best one there is.
  if (ready) return ready.size ? { path, size: ready.size } : null;
  return turn(async () => {
    const small = await convert(
      await readFile(objectPath(material, id)),
      width,
    );
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const draft = `${path}.${randomUUID()}`;
    await writeFile(draft, small ?? "", { mode: 0o600 });
    await rename(draft, path);
    return small && { path, size: small.length };
  });
}

// The copy for this width, or null when the original serves better. It rejects when a copy
// could not be made this time, and the next request may try again.
export function sizedImage(material: string, id: string, width: ImageWidth) {
  const key = `${id}-${width}`;
  const known = making.get(key);
  if (known) return known;
  const fresh = make(material, id, width).finally(() => making.delete(key));
  making.set(key, fresh);
  return fresh;
}
