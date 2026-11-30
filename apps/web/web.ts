import { homeLive } from "./live-page.js";
import { clubContent } from "./club-page.js";
import { homeAnnouncements } from "./announcements-page.js";
import {
  profileLink,
  profileSelection,
  serveProfile,
} from "./profile-gateway.js";
import { profileMenu } from "../../packages/contracts/verification-profiles.js";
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
import { isAccountApiRoute, proxyAccountApi } from "./auth-proxy.js";

import {
  serveFeatureChecks,
  verificationEnabled,
  verificationLink,
  verificationRoute,
} from "./feature-check-page.js";
import { accountView } from "../../packages/contracts/identity.js";
import { recentKnowledge } from "./knowledge-page.js";
import { homeLearning } from "./learner-page.js";
import { homePage } from "./cabinet-shell.js";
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
    "/packages/contracts/club-guides.js": "../../browser/club-guides.js",
    "/club-guides.js": "./club-guides-client.js",
    "/club.js": "./club-client.js",
    "/packages/contracts/club-id.js": "../../packages/contracts/club-id.js",
    "/commerce.js": "./commerce-client.js",
    "/live.js": "./live-client.js",
    "/programmes.js": "./programmes-client.js",
    "/video-client.js": "./video-client.js",
    "/video-transfer.js": "./video-transfer.js",
    "/materials.js": "./materials-client.js",
    "/knowledge.js": "./knowledge-client.js",
    "/learning.js": "./learning-client.js",
    "/entry-route.js": "./entry-route.js",
    "/cabinet-theme.js": "./cabinet-theme.js",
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
const assets = new Map([
  [
    "/fonts/manrope.ttf",
    {
      type: "font/ttf",
      bytes: readFileSync(new URL("./assets/manrope.ttf", import.meta.url)),
    },
  ],
  [
    "/cabinet.css",
    {
      type: "text/css; charset=utf-8",
      bytes: readFileSync(new URL("./assets/cabinet.css", import.meta.url)),
    },
  ],
]);

const handleRequest: RequestListener = (req, res) => {
  const asset = req.method === "GET" && assets.get(req.url ?? "");
  if (asset) {
    res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
    return;
  }
  if (
    !process.env.SCENARIO_CHILD &&
    !runHost.test(req.headers.host ?? "") &&
    (req.url === profileMenu ||
      req.url?.startsWith(profileMenu + "/") ||
      profileSelection(req) !== undefined)
  ) {
    serveProfile(req, res).catch(() =>
      res.headersSent ? res.destroy() : res.writeHead(503).end(),
    );
    return;
  }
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
    req.url?.split("?")[0] === "/club" ||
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
    /^\/(?:offers(?:\/[^/?]+)?|orders(?:\/[a-f0-9-]{36})?|checkout|author\/payments|api\/v1\/commerce\/(?:orders\/[a-f0-9-]{36}\/status|subscription\/cancel|offers\/[a-f0-9-]{36}|[^/?]+)|billing\/tbank\/notification|integrations\/payments\/test)$/.test(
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
    (req.url?.split("?")[0] === "/account" ||
      req.url === "/author" ||
      req.url === "/author/clients")
  ) {
    res
      .writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          req.url === "/author/clients"
            ? "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
            : "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      })
      .end(
        req.url === "/author/clients"
          ? delegationPage
          : accountPage(
              req.url === "/author",
              req.url?.startsWith("/account?returnTo="),
            ),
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
  if (req.method === "GET" && req.url?.split("?")[0] === "/") {
    serveHome(req.headers.cookie, res).catch(() =>
      res.writeHead(503).end("Кабинет временно недоступен"),
    );
    return;
  }
  if (
    req.method !== "GET" ||
    !["/health", "/api/v1/stand"].includes(req.url ?? "")
  ) {
    res.writeHead(404).end();
    return;
  }
  fetchSample()
    .then((sample) => {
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
      res.writeHead(200).end();
    })
    .catch(() => res.writeHead(503).end("Стенд временно недоступен"));
};

async function serveHome(
  cookie: string | undefined,
  res: import("node:http").ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  if (cookie) {
    const result = await fetch(
      new URL("/api/v1/account", process.env.API_URL),
      {
        headers: { Cookie: cookie },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (result.ok) {
      const account = accountView.parse(await result.json());
      const response = await fetch(
        new URL("/api/v1/courses/knowledge?filter=recent", process.env.API_URL),
        { headers: { Cookie: cookie }, signal: AbortSignal.timeout(5000) },
      ).catch(() => null);
      const recent = recentKnowledge(
        response?.ok ? await response.json().catch(() => null) : null,
      );
      res.end(
        homePage(
          account.role === "author"
            ? profileLink + (verificationEnabled ? " " + verificationLink : "")
            : "",
          (await clubContent(cookie, true).catch(
            () => '<p><a href="/club">Перейти в клуб</a></p>',
          )) +
            (await homeLearning(cookie)) +
            (await homeLive(cookie).catch(
              () => "<p>Расписание временно недоступно.</p>",
            )) +
            (await homeAnnouncements(cookie).catch(
              () => "<p>Объявления временно недоступны.</p>",
            )) +
            recent,
        ),
      );
      return;
    }
    if (result.status !== 401) throw new Error("Account unavailable");
  }
  res.end(accountPage(false, true));
}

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
