import { open } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { draft } from "../../packages/contracts/materials.js";
import {
  recordingDirectory,
  recordingLesson,
  matchesRecording,
} from "./linked-recording.js";

function rangeFor(value: string | undefined, size: number) {
  if (!value) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end) return { start, end };
  return undefined;
}

// A byte range and a poster require the same current rights as the lesson.
// Never expose a filesystem path or a provider download URL to the browser.
export async function serveRecording(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const match = /^\/recordings\/([a-f0-9-]{36})\.(mp4|jpg)$/.exec(
    req.url ?? "",
  );
  const block = match?.[1];
  const lesson = block && recordingLesson(block);
  if (
    !recordingDirectory ||
    !lesson ||
    !block ||
    !match ||
    !["GET", "HEAD"].includes(req.method ?? "") ||
    !req.headers.cookie
  ) {
    res.writeHead(404).end();
    return;
  }
  const response = await fetch(
    new URL("/api/v1/lessons/" + lesson, process.env.API_URL),
    {
      headers: { Cookie: req.headers.cookie },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  const material = response.ok
    ? z.object({ material: draft }).parse(await response.json()).material
    : null;
  const body = material?.blocks.find((b) => b.id === block)?.body;
  if (
    material?.id !== lesson ||
    body?.kind !== "text" ||
    body.style !== "markdown" ||
    !matchesRecording(lesson, block, body.text)
  ) {
    res.writeHead(404).end();
    return;
  }
  const file = await open(
    join(recordingDirectory, block + "." + match[2]),
    "r",
  ).catch(() => null);
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  try {
    const { size } = await file.stat();
    const range = req.headers.range;
    const bounds = rangeFor(range, size);
    if (!bounds) {
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      return;
    }
    const { start, end } = bounds;
    res.writeHead(range ? 206 : 200, {
      "Content-Type": match[2] === "mp4" ? "video/mp4" : "image/jpeg",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === "HEAD") res.end();
    else await pipeline(file.createReadStream({ start, end }), res);
  } finally {
    await file.close();
  }
}
