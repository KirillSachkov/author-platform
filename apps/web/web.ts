import { createHash } from "node:crypto";
import { serveRecording } from "./recording-stream.js";
import { inspectPage } from "./reader-view.js";
import { readCabinet } from "./cabinet-shell.js";
import { readerPreview } from "./reader-preview.js";
import { allowLocalRoles, localRequest } from "./local-roles.js";
import { isWorkshop, serveWorkshop } from "./workshop-page.js";
import { serveDiagnostics } from "./diagnostics-page.js";
import { diagnosticsPath } from "../../packages/contracts/diagnostics.js";
import { isAuthoringRoute, serveAuthoring } from "./authoring.js";
import {
  isProfileRoute,
  profileSelection,
  profilesEnabled,
  refuseProfiles,
  serveProfile,
} from "./profile-gateway.js";
import {
  reportsPath,
  recordForm,
} from "../../packages/contracts/check-reports.js";
import { serveReports } from "./check-reports.js";
import { serveTrial } from "./trial-gateway.js";
import {
  trialForm,
  simulationApi,
} from "../../packages/contracts/verification-profiles.js";
import { redirectFormerLesson } from "./former-lesson.js";
import { serveRun } from "./scenario-gateway.js";
import {
  runHost,
  scenarioControl,
  scenarioApi,
} from "../../packages/contracts/scenarios.js";
import { serveEvents } from "./event-page.js";
import { eventRoutes } from "../../packages/contracts/event-feed.js";
import { recoveryRoute, serveRecovery, serveSupport } from "./support-page.js";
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
import { serveAuthor } from "./admin-page.js";
import { serveSettings, settingsRoute } from "./admin-settings-page.js";
import { isAuthorClient, proxyAuthorClient } from "./author-client-proxy.js";
import { serveDelegation } from "./delegation-page.js";
import { readFileSync } from "node:fs";
import {
  createServer,
  type RequestListener,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createTlsServer } from "node:https";
import { fetchSample } from "../../packages/contracts/stand.js";

import { serveHome } from "./home.js";
import { redirectLogin, serveAccount } from "./account-page.js";
import { isAccountApiRoute, proxyAccountApi } from "./auth-proxy.js";

import {
  serveFeatureChecks,
  verificationEnabled,
  verificationRoute,
} from "./feature-check-page.js";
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
    "/local-roles.js": "./local-roles-client.js",
    "/telegram-stats.js": "./telegram-stats-client.js",
    "/views.js": "./views-client.js",
    "/support.js": "./support-client.js",
    "/community.js": "./community-client.js",
    "/packages/contracts/funnels.js": "../../browser/funnels.js",
    "/workshop.js": "./workshop-client.js",
    "/workshop-content.js": "./workshop-content.js",
    "/html.js": "./html.js",
    "/funnels.js": "../../browser/funnels-client.js",
    "/packages/contracts/club-guides.js": "../../browser/club-guides.js",
    "/club-guides.js": "./club-guides-client.js",
    "/club.js": "./club-client.js",
    "/club-agreement-client.js": "./club-agreement-client.js",
    "/enrollment-client.js": "./enrollment-client.js",
    "/packages/contracts/club-id.js": "../../packages/contracts/club-id.js",
    "/commerce.js": "./commerce-client.js",
    "/packages/contracts/receipt-contact.js":
      "../../browser/receipt-contact.js",
    "/live.js": "./live-client.js",
    "/reorder.js": "./reorder.js",
    "/home.js": "./home-client.js",
    "/edit.js": "./edit-client.js",
    "/programmes.js": "./programmes-client.js",
    "/video-client.js": "./video-client.js",
    "/annotation-editor.js": "./annotation-editor.js",
    "/packages/contracts/video-annotations.js":
      "../../browser/video-annotations.js",
    "/kinescope-player.js": "./kinescope-player.js",
    "/lesson-draft.js": "./lesson-draft.js",
    "/video-time.js": "./video-time.js",
    "/video-transfer.js": "./video-transfer.js",
    "/materials.js": "./materials-client.js",
    "/delivery.js": "./delivery-client.js",
    "/knowledge.js": "./knowledge-client.js",
    "/learning.js": "./learning-client.js",
    "/entry-route.js": "./entry-route.js",
    "/sign-in-lock.js": "./sign-in-lock.js",
    "/learning-sign-in.js": "./learning-sign-in.js",
    "/cabinet-theme.js": "./cabinet-theme.js",
    "/cabinet-navigation.js": "./cabinet-navigation.js",
    "/reader-path.js": "./reader-path.js",
    "/navigation-prototype.js": "./navigation-prototype.js",
    "/cabinet.js": "./cabinet-client.js",
    "/account.js": "./account-client.js",
    "/delegation.js": "../../browser/delegation-client.js",
    "/packages/contracts/learning.js": "../../browser/learning.js",
    "/packages/contracts/command-reply.js": "../../browser/command-reply.js",
    "/packages/contracts/video-result.js":
      "../../packages/contracts/video-result.js",
    "/packages/contracts/contact-result.js":
      "../../packages/contracts/contact-result.js",
  }).map(([route, file]) => [
    route,
    // A blocking script runs before the first paint and cannot be a module.
    route === "/cabinet-theme.js"
      ? Buffer.from(
          readFileSync(new URL(file, import.meta.url), "utf8").replace(
            /\nexport \{\};\s*$/,
            "\n",
          ),
        )
      : readFileSync(new URL(file, import.meta.url)),
  ]),
);
const asset = (name: string) =>
  readFileSync(new URL("./assets/" + name, import.meta.url));
const style = (...names: string[]) => ({
  type: "text/css; charset=utf-8",
  bytes: Buffer.concat(names.map(asset)),
});
const assets = new Map([
  ...(readerPreview
    ? [
        [
          "/cards-prototype.mp4",
          { type: "video/mp4", bytes: asset("cards-prototype.mp4") },
        ] as const,
      ]
    : []),
  ...["manrope.ttf", "jetbrains-mono.ttf"].map(
    (name) =>
      ["/fonts/" + name, { type: "font/ttf", bytes: asset(name) }] as const,
  ),
  [
    "/cabinet.css",
    style(
      "fonts.css",
      "scale.css",
      "design/learner.css",
      "cabinet.css",
      "buyer.css",
      "edit-preview.css",
      "top.css",
      "local-roles.css",
      "mist.css",
      ...(readerPreview ? ["navigation-prototype.css", "overview.css"] : []),
    ),
  ],
  [
    "/author.css",
    style(
      "fonts.css",
      "scale.css",
      "design/author.css",
      "author.css",
      "edit.css",
      "admin.css",
      "local-roles.css",
      "mist.css",
    ),
  ],
]);

// Only immutable in-process asset buffers get validators. HTML remains private.
const validators = new WeakMap<Buffer, string>();
function sendStatic(
  req: IncomingMessage,
  res: ServerResponse,
  bytes: Buffer,
  type: string,
) {
  let tag = validators.get(bytes);
  if (!tag) {
    tag = `"${createHash("sha256").update(bytes).digest("base64url")}"`;
    validators.set(bytes, tag);
  }
  res.setHeader("ETag", tag);
  res.setHeader("Cache-Control", "no-cache");
  if (
    req.headers["if-none-match"]
      ?.split(",")
      .some(
        (value) =>
          value.trim().replace(/^W\//, "") === tag || value.trim() === "*",
      )
  ) {
    res.writeHead(304).end();
    return;
  }
  res
    .writeHead(200, {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
    })
    .end(bytes);
}

const handleRequest: RequestListener = (req, res) => {
  const render = () =>
    localRequest.run(allowLocalRoles(req), () => serve(req, res));
  if (
    req.url?.includes("?") &&
    new URLSearchParams(req.url.slice(req.url.indexOf("?") + 1)).has("viewAs")
  ) {
    inspectPage(req, res, readCabinet, render).catch(() =>
      res.writeHead(503).end(),
    );
  } else render();
};
const serve: RequestListener = (req, res) => {
  if (req.url === recordForm || req.url === reportsPath) {
    serveReports(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  const asset = req.method === "GET" && assets.get(req.url ?? "");
  if (asset) {
    if (asset.type === "video/mp4") {
      const size = asset.bytes.length;
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
      res.setHeader("Accept-Ranges", "bytes");
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start > end)
          res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        else
          res
            .writeHead(206, {
              "Content-Type": asset.type,
              "Content-Range": `bytes ${start}-${end}/${size}`,
              "Content-Length": end - start + 1,
            })
            .end(asset.bytes.subarray(start, end + 1));
        return;
      }
      res.setHeader("Content-Length", size);
    }
    if (asset.type === "video/mp4")
      res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
    else sendStatic(req, res, asset.bytes, asset.type);
    return;
  }
  if (req.url?.startsWith(trialForm) || req.url?.startsWith(simulationApi)) {
    serveTrial(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (
    profilesEnabled &&
    !runHost.test(req.headers.host ?? "") &&
    (isProfileRoute(req) || profileSelection(req) !== undefined)
  ) {
    serveProfile(req, res).catch(() =>
      res.headersSent ? res.destroy() : res.writeHead(503).end(),
    );
    return;
  }
  if (
    runHost.test(req.headers.host ?? "") ||
    req.url === scenarioApi ||
    req.url?.startsWith(scenarioControl)
  ) {
    if (
      !verificationEnabled ||
      process.env.STAND_TLS === "1" ||
      process.env.SCENARIO_CHILD
    ) {
      res.writeHead(404).end();
      return;
    }
    serveRun(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (isProfileRoute(req)) {
    refuseProfiles(res);
    return;
  }
  if (req.method === "GET" && req.url?.startsWith("/materials/")) {
    redirectFormerLesson(req.url.slice("/materials/".length), res).catch(() =>
      res.writeHead(503).end(),
    );
    return;
  }
  if (isAuthorClient(req.url)) {
    proxyAuthorClient(req, res).catch(() => res.destroy());
    return;
  }
  if (req.url === diagnosticsPath || req.url === "/author/diagnostics") {
    serveDiagnostics(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (
    [
      ...eventRoutes,
      "/author/events",
      "/author/events/report",
      "/author/events/contact",
    ].includes((req.url ?? "").split("?")[0] ?? "")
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
    /^\/author\/support(?:$|[/?])/.test(req.url ?? "")
  ) {
    serveSupport(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url?.split("?")[0] === "/author") {
    serveAuthor(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url === settingsRoute) {
    serveSettings(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url === "/author/clients") {
    serveDelegation(req, res).catch(() => res.destroy());
    return;
  }
  if (
    req.url?.startsWith("/communities/") ||
    /^\/club(?:[/?]|$)/.test(req.url ?? "") ||
    req.url?.startsWith("/api/v1/community/")
  ) {
    serveCommunity(req, res).catch(() => res.writeHead(503).end());
    return;
  }
  if (isWorkshop(req.url)) {
    serveWorkshop(req, res).catch(() => res.writeHead(503).end());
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
    /^\/(?:club-terms(?:\/\d+)?|offers(?:\/[^/?]+)?|orders(?:\/[a-f0-9-]{36})?|checkout|author\/payments|api\/v1\/commerce\/(?:orders\/[a-f0-9-]{36}\/(?:status|club-agreement)|club-terms\/(?:current|\d+)|subscription\/(?:cancel|accept|refuse)|offers\/[a-f0-9-]{36}(?:\/purchase-terms)?|[^/?]+)|billing\/tbank\/notification|integrations\/payments\/test)$/.test(
      (req.url ?? "").split("?")[0] ?? "",
    )
  ) {
    serveCommerce(req, res).catch(() =>
      res.writeHead(503).end("Оплата временно недоступна"),
    );
    return;
  }
  if (req.url?.startsWith("/recordings/")) {
    serveRecording(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(503).end();
      else res.destroy();
    });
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
  if (isAuthoringRoute(req)) {
    serveAuthoring(req, res).catch(() =>
      res.headersSent
        ? res.destroy()
        : res
            .writeHead(503, { "Cache-Control": "no-store" })
            .end("Кабинет автора временно недоступен"),
    );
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
  if (req.method === "GET" && /^\/login\/?(?:$|\?)/.test(req.url ?? "")) {
    redirectLogin(req, res);
    return;
  }
  if (req.method === "GET" && req.url?.split("?")[0] === "/account") {
    serveAccount(req, res).catch(() => res.destroy());
    return;
  }
  if (req.url === "/local-roles.js" && !localRequest.getStore()) {
    res.writeHead(404).end();
    return;
  }
  const script = req.method === "GET" && scripts.get(req.url ?? "");
  if (script) {
    sendStatic(req, res, script, "text/javascript; charset=utf-8");
    return;
  }
  if (isAccountApiRoute(req)) {
    proxyAccountApi(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url?.split("?")[0] === "/") {
    serveHome(req, res).catch(() =>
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
