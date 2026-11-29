import { serveRun } from "./scenario-gateway.js";
import {
  runHost,
  scenarioControl,
} from "../../packages/contracts/scenarios.js";
import { serveEvents } from "./event-page.js";
import { feedPath } from "../../packages/contracts/event-feed.js";
import {
  recoveryRoute,
  serveRecovery,
  serveSupport,
  supportRoute,
} from "./support-page.js";
import {
  proxyRecoveryConfirmation,
  proxySupport,
  recoveryConfirmPath,
} from "./support-api.js";
import { supportPath } from "../../packages/contracts/support.js";
import { serveCommunity } from "./community-page.js";
import { isFunnelRoute, serveFunnels } from "./funnels-page.js";
import { serveCommerce } from "./commerce-page.js";
import { serveCourses } from "./programmes-page.js";
import {
  webhookPath,
  authorizationPath,
} from "../../packages/contracts/video.js";
import { request as httpRequest } from "node:http";
import { isMaterialRoute, serveMaterials } from "./materials-page.js";
import { delegationPage } from "./delegation-page.js";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { fetchSample } from "../../packages/contracts/stand.js";

import { accountPage } from "./account-page.js";
import {
  isAccountApiRoute,
  proxyAccountApi,
  readAuthorAccess,
} from "./auth-proxy.js";

import {
  serveFeatureChecks,
  verificationEnabled,
  verificationLink,
  verificationRoute,
} from "./feature-check-page.js";
import { escapeHtml } from "./html.js";
import {
  mobilePrototypeRoute,
  mobilePrototypeScript,
  serveMobilePrototype,
} from "./mobile-prototype-page.js";

const scripts = new Map(
  Object.entries({
    ...(verificationEnabled
      ? { [mobilePrototypeScript]: "./mobile-prototype-client.js" }
      : {}),
    "/support.js": "./support-client.js",
    "/community.js": "./community-client.js",
    "/packages/contracts/funnels.js": "../../browser/funnels.js",
    "/funnels.js": "./funnels-client.js",
    "/club.js": "./club-client.js",
    "/packages/contracts/club-id.js": "../../packages/contracts/club-id.js",
    "/commerce.js": "./commerce-client.js",
    "/programmes.js": "./programmes-client.js",
    "/video-client.js": "./video-client.js",
    "/video-transfer.js": "./video-transfer.js",
    "/materials.js": "./materials-client.js",
    "/learning.js": "./learning-client.js",
    "/account.js": "./account-client.js",
    "/delegation.js": "./delegation-client.js",
    "/packages/contracts/learning.js": "../../browser/learning.js",
    "/packages/contracts/command-reply.js": "../../browser/command-reply.js",
    "/packages/contracts/video-result.js":
      "../../packages/contracts/video-result.js",
    "/packages/contracts/contact-result.js":
      "../../packages/contracts/contact-result.js",
  }).map(([route, file]) => [
    route,
    readFileSync(new URL(file, import.meta.url)),
  ]),
);
const handleRequest: RequestListener = (req, res) => {
  if (
    runHost.test(req.headers.host ?? "") ||
    req.url?.startsWith(scenarioControl)
  ) {
    if (!verificationEnabled || process.env.STAND_TLS === "1") {
      res.writeHead(404).end();
      return;
    }
    serveRun(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (
    [feedPath, "/author/events"].includes((req.url ?? "").split("?")[0] ?? "")
  ) {
    serveEvents(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (req.method === "POST" && req.url === recoveryConfirmPath) {
    proxyRecoveryConfirmation(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url?.split("?")[0] === recoveryRoute) {
    serveRecovery(req, res);
    return;
  }
  if (req.method === "POST" && req.url === supportPath) {
    proxySupport(req, res).catch(() => res.destroy());
    return;
  }
  if (
    req.method === "GET" &&
    (req.url === supportRoute || req.url?.startsWith(supportRoute + "/"))
  ) {
    serveSupport(req, res).catch(() => res.destroy());
    return;
  }
  if (
    req.url?.startsWith("/communities/") ||
    req.url === "/club" ||
    req.url?.startsWith("/api/v1/community/")
  ) {
    serveCommunity(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (isFunnelRoute(req)) {
    serveFunnels(req, res).catch(() =>
      res
        .writeHead(503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        })
        .end(JSON.stringify({ error: "unavailable" })),
    );
    return;
  }
  if (
    /^\/(?:offers(?:\/[^/?]+)?|orders(?:\/[a-f0-9-]{36})?|checkout|author\/payments|api\/v1\/commerce\/(?:subscription\/cancel|offers\/[a-f0-9-]{36}|[^/?]+)|billing\/tbank\/notification|integrations\/payments\/test)$/.test(
      (req.url ?? "").split("?")[0] ?? "",
    )
  ) {
    serveCommerce(req, res).catch(() =>
      res.writeHead(503).end("Оплата временно недоступна"),
    );
    return;
  }
  if (/^\/(?:api\/v1\/)?(?:courses|lessons)(?:$|[/?])/.test(req.url ?? "")) {
    serveCourses(req, res).catch(() =>
      res.writeHead(503).end("Программы временно недоступны"),
    );
    return;
  }
  if (
    (req.url === webhookPath || req.url === authorizationPath) &&
    req.method === "POST"
  ) {
    const upstream = httpRequest(
      new URL(req.url, process.env.API_URL),
      {
        method: "POST",
        headers: {
          authorization: req.headers.authorization ?? "",
          "content-type": req.headers["content-type"] ?? "",
        },
      },
      (reply) => {
        res.writeHead(reply.statusCode ?? 503, { "cache-control": "no-store" });
        reply.pipe(res);
      },
    );
    upstream.on("error", () => res.writeHead(503).end());
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
    return;
  }
  if (isMaterialRoute(req)) {
    serveMaterials(req, res).catch(() =>
      res
        .writeHead(503, { "Cache-Control": "no-store" })
        .end("Материалы временно недоступны"),
    );
    return;
  }
  if (
    verificationEnabled &&
    req.method === "GET" &&
    req.url?.startsWith(mobilePrototypeRoute) &&
    req.url.split("?")[0] === mobilePrototypeRoute
  ) {
    serveMobilePrototype(req, res, new URL(req.url, "http://localhost")).catch(
      () => res.destroy(),
    );
    return;
  }
  if (
    verificationEnabled &&
    req.method === "GET" &&
    req.url === verificationRoute
  ) {
    serveFeatureChecks(req, res).catch(() => res.destroy());
    return;
  }
  if (
    req.method === "GET" &&
    ["/account", "/author", "/author/clients"].includes(req.url ?? "")
  ) {
    res
      .writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      })
      .end(
        req.url === "/author/clients"
          ? delegationPage
          : accountPage(req.url === "/author"),
      );
    return;
  }
  const script = req.method === "GET" && scripts.get(req.url ?? "");
  if (script) {
    res
      .writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      })
      .end(script);
    return;
  }
  if (isAccountApiRoute(req)) {
    proxyAccountApi(req, res).catch(() => res.destroy());
    return;
  }
  if (
    req.method !== "GET" ||
    !["/", "/health", "/api/v1/stand"].includes(req.url ?? "")
  ) {
    res.writeHead(404).end();
    return;
  }
  fetchSample()
    .then(async (sample) => {
      if (sample.revision !== process.env.REVISION) {
        res.writeHead(503).end();
        return;
      }
      if (req.url === "/api/v1/stand") {
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(sample));
        return;
      }
      if (req.url === "/health") {
        res.writeHead(200).end();
        return;
      }
      const link =
        verificationEnabled &&
        (await readAuthorAccess(req.headers.cookie)) === 200
          ? verificationLink
          : "";
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        ...(verificationEnabled ? { "Cache-Control": "no-store" } : {}),
      }).end(`<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Авторская платформа</title>
<style>body{font:18px/1.5 system-ui;margin:clamp(1rem,7vw,6rem);max-width:46rem;color:#202c28;background:#f7f8f4}h1{font-family:Georgia,serif;font-size:clamp(2.3rem,7vw,4rem)}code{overflow-wrap:anywhere}</style>
<main><nav><a href="/offers">Предложения</a> · <a href="/courses">Курсы</a> · <a href="/account">Личный кабинет</a> ${link}</nav><h1>${escapeHtml(sample.sample)}</h1><p>Ревизия стенда<br><code>${sample.revision}</code></p></main></html>`);
    })
    .catch(() => res.writeHead(503).end("Стенд временно недоступен"));
};

export const webServer =
  process.env.STAND_TLS === "1"
    ? createTlsServer(
        {
          cert: readFileSync("/stand-tls/cert.pem"),
          key: readFileSync("/stand-tls/key.pem"),
        },
        handleRequest,
      )
    : createServer(handleRequest);
const port = Number(process.env.PORT ?? 8080);
if (!process.env.SCENARIO_CHILD)
  webServer.listen(port, port === 0 ? "127.0.0.1" : undefined, () => {
    const address = webServer.address();
    if (address && typeof address === "object") {
      console.log(`Web listening on ${address.port}`);
    }
  });
