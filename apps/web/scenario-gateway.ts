import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { readAuthorAccess } from "./auth-proxy.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ownerHost,
  runHost,
  scenarioControl,
} from "../../packages/contracts/scenarios.js";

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
  let port = new URL("http://" + host).port || "80";
  if (!run) {
    const access = await readAuthorAccess(req.headers.cookie);
    if (access !== 200) {
      res.writeHead(access).end();
      return;
    }
    if (host.split(":")[0]?.endsWith(".localhost")) {
      port = (
        await readFile(
          join(
            process.env.PLATFORM_VERIFICATION_EVIDENCE!,
            "scenario-port.json",
          ),
          "utf8",
        )
      ).trim();
      if (!/^\d{1,5}$/.test(port) || +port > 65535 || +port < 1)
        throw Error("Invalid stand port");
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
        "x-scenario-port": port,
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
