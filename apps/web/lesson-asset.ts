import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const passed = [
  "content-type",
  "content-length",
  "content-disposition",
  "content-security-policy",
  "cache-control",
  "etag",
];

// A lesson file goes through piece by piece, so its size costs no memory here.
// The server decides who may read it and how long a browser may keep it.
export async function sendAsset(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  headers: Headers,
) {
  const known = req.headers["if-none-match"];
  if (known) headers.set("if-none-match", known);
  const call = new AbortController();
  // Only the wait for an answer is limited: a slow phone may take a file for minutes.
  const wait = setTimeout(() => call.abort(), 10000);
  const abort = () => call.abort();
  res.once("close", abort);
  try {
    const reply = await fetch(new URL(path, process.env.API_URL), {
      headers,
      redirect: "error",
      signal: call.signal,
    });
    clearTimeout(wait);
    for (const name of passed) {
      const value = reply.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.writeHead(reply.status);
    if (!reply.body) {
      res.end();
      return;
    }
    await pipeline(
      Readable.fromWeb(reply.body as Parameters<typeof Readable.fromWeb>[0]),
      res,
    );
  } finally {
    clearTimeout(wait);
    res.off("close", abort);
  }
}
