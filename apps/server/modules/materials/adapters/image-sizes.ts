import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImageWidth } from "../../../../../packages/contracts/materials.js";
import { objectPath } from "./objects.js";

// Smaller copies are made on the first request and can be made again at any time. They
// stay outside the object directory, which every backup copies and every restore counts.
// Objects never change under their key, so a copy never becomes outdated.
const folder = join(tmpdir(), "lesson-image-sizes");
const maxPixels = 24_000_000;
// A progressive picture and a WebP are unpacked whole. A small file can hold a hundred
// megabytes of pixels, and two of those would end the process.
const maxUnpacked = 20 * 1024 * 1024;
const light = 40 * 1024;
const converting = 1;
const maxWaiting = 32;
// A reader waits this long, then takes the original while the copy is still being made.
const patience = 1500;
// After a failure, such as a full disk, originals go out for a while without new attempts.
const pause = 60_000;
// Change it together with the conversion: browsers keep their copy for as long as it matches.
export const imageEdition = "1";

let running = 0;
let pausedUntil = 0;
const waiting: (() => void)[] = [];
const started = new Map<string, Promise<SizedImage | null>>();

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
    const facts = await image.metadata();
    if ((facts.pages ?? 1) > 1) return null;
    const unpacked =
      facts.width *
      facts.height *
      facts.channels *
      (facts.depth === "uchar" ? 1 : 2);
    if (
      (facts.isProgressive || facts.format === "webp") &&
      unpacked > maxUnpacked
    )
      return null;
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
  const path = join(folder, `${id}-${width}.${imageEdition}`);
  const ready = await stat(path).catch(() => null);
  // An empty copy remembers that the original is the best one there is.
  if (ready) return ready.size ? { path, size: ready.size } : null;
  return turn(async () => {
    if (Date.now() < pausedUntil) throw new Error("Conversions are paused");
    const draft = `${path}.${randomUUID()}`;
    try {
      const small = await convert(
        await readFile(objectPath(material, id)),
        width,
      );
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(draft, small ?? "", { mode: 0o600 });
      await rename(draft, path);
      return small && { path, size: small.length };
    } catch (error) {
      pausedUntil = Date.now() + pause;
      await rm(draft, { force: true });
      throw error;
    }
  });
}

// The copy for this width, or null when the original serves better. It rejects when a copy
// is not there in time, and the next request may try again.
export async function sizedImage(
  material: string,
  id: string,
  width: ImageWidth,
) {
  const key = `${id}-${width}`;
  let making = started.get(key);
  if (!making) {
    making = make(material, id, width).finally(() => started.delete(key));
    // Everybody may have stopped waiting by the time it fails.
    making.catch(() => undefined);
    started.set(key, making);
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      making,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("The copy is not ready yet"));
        }, patience);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
