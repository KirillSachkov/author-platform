import { createServer } from "node:http";
import { getStandSample } from "./modules/stand/index.js";

import { toNodeHandler } from "better-auth/node";
import { handleIdentity } from "./modules/identity/index.js";

const identity = toNodeHandler(handleIdentity);
createServer((req, res) => {
  if (/^\/api\/v1\/(?:auth\/|account$|author$)/u.test(req.url ?? "")) {
    res.setHeader("Cache-Control", "no-store");
    identity(req, res).catch(() => {
      res
        .writeHead(503, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: "unavailable" }));
    });
    return;
  }
  if (
    req.method !== "GET" ||
    !["/api/v1/stand", "/health"].includes(req.url ?? "")
  ) {
    res.writeHead(404).end();
    return;
  }
  void getStandSample().then(
    (sample) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(sample)),
    () => res.writeHead(503).end(),
  );
}).listen(8080);
