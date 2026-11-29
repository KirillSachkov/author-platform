import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { readAuthorAccess } from "./auth-proxy.js";
import { scenarioControl } from "../../packages/contracts/scenarios.js";

export const runHost = /^run-([a-f0-9]{32})\.localhost(?::\d+)?$/;
const ownerHost = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/;

export async function serveRun(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers.host ?? "";
  const run = runHost.exec(host)?.[1];
  const path = req.url ?? "/";
  res.setHeader("Cache-Control", "no-store");
  if (!run && !ownerHost.test(host)) {
    res.writeHead(403).end();
    return;
  }
  if (req.method !== "GET" && req.headers.origin !== "http://" + host) {
    res.writeHead(403).end();
    return;
  }
  if (!run) {
    const access = await readAuthorAccess(req.headers.cookie);
    if (access !== 200) {
      res.writeHead(access).end();
      return;
    }
  }
  const upstream = request(
    new URL(process.env.API_URL!),
    {
      path: run
        ? "/internal/scenarios/view/" + run + path
        : "/internal/scenarios/manage" + path.slice(scenarioControl.length),
      method: req.method,
      headers: {
        host,
        cookie: req.headers.cookie ?? "",
        origin: req.headers.origin ?? "",
        "content-type":
          req.headers["content-type"] ?? "application/octet-stream",
      },
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 503, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(503).end(),
  );
  req.pipe(upstream);
}
