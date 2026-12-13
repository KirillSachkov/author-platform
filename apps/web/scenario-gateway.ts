import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { readAuthorAccess } from "./auth-proxy.js";
import {
  validScenarioHost,
  validScenarioOrigin,
  runHost,
  scenarioControl,
  scenarioApi,
} from "../../packages/contracts/scenarios.js";

export async function serveRun(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers.host ?? "";
  const run = runHost.exec(host)?.[1];
  const path = req.url ?? "/";
  const delegated = path === scenarioApi;
  res.setHeader("Cache-Control", "no-store");
  if ((delegated && run) || !validScenarioHost(host)) {
    res.writeHead(403).end();
    return;
  }
  if (
    req.method !== "GET" &&
    !validScenarioOrigin(host, req.headers.origin, delegated)
  ) {
    res.writeHead(403).end();
    return;
  }
  if (!run && !delegated) {
    const access = await readAuthorAccess(req.headers.cookie);
    if (access !== 200) {
      res.writeHead(access).end();
      return;
    }
  }
  const upstream = request(
    new URL(process.env.API_URL!),
    {
      path: delegated
        ? "/internal/scenarios/api"
        : run
          ? "/internal/scenarios/view/" + run + path
          : "/internal/scenarios/manage" + path.slice(scenarioControl.length),
      method: req.method,
      headers: {
        host,
        ...(delegated
          ? { authorization: req.headers.authorization ?? "" }
          : { cookie: req.headers.cookie ?? "" }),
        ...(req.headers.origin === undefined
          ? {}
          : { origin: req.headers.origin }),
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
