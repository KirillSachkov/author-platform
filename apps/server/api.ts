import { createServer } from "node:http";
import { getStandSample } from "./modules/stand/index.js";

import { toNodeHandler } from "better-auth/node";
import {
  handleIdentity,
  deliverContactNotification,
} from "./modules/identity/index.js";

import { handleDelegation } from "./modules/delegation/index.js";
const delegation = toNodeHandler(handleDelegation);
const identity = toNodeHandler(handleIdentity);
createServer((req, res) => {
  const delegated = req.url?.startsWith("/api/v1/delegation/");
  if (
    delegated ||
    /^\/api\/v1\/(?:auth\/|account(?:$|\/contact\/)|author$)/u.test(
      req.url ?? "",
    )
  ) {
    res.setHeader("Cache-Control", "no-store");
    (delegated ? delegation : identity)(req, res).catch(() => {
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

function deliverPendingMail() {
  deliverContactNotification().then(scheduleMail, () => {
    console.error("Contact notification queue unavailable");
    scheduleMail();
  });
}
function scheduleMail() {
  setTimeout(deliverPendingMail, 5000).unref();
}
deliverPendingMail();
