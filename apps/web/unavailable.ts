import type { ServerResponse } from "node:http";

// A handler may fail before or after its answer has started. A second head would
// throw inside the error handler and end the whole process with every open page.
export function unavailable(
  res: ServerResponse,
  text?: string,
  headers: Record<string, string> = {},
) {
  if (res.headersSent) res.destroy();
  else res.writeHead(503, headers).end(text);
}
