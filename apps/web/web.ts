import { serveAsset } from "./assets.js";
import { serveRecording } from "./recording-stream.js";
import { allowLocalRoles, localRequest } from "./local-roles.js";
import { isWorkshop, serveWorkshop } from "./workshop-page.js";
import { serveDiagnostics } from "./diagnostics-page.js";
import { diagnosticsPath } from "../../packages/contracts/diagnostics.js";
import { isAuthoringRoute, serveAuthoring } from "./authoring.js";
import {
  reportsPath,
  recordForm,
} from "../../packages/contracts/check-reports.js";
import { serveReports } from "./check-reports.js";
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
import { appOpenPath } from "../../packages/contracts/telegram-profile.js";
import { proxyAppOpen } from "./app-open.js";
import { serveCommerce } from "./commerce-page.js";
import { clubPreviewRoute, serveClubPreview } from "./club-preview.js";
import { serveCourses } from "./programmes-page.js";
import {
  webhookPath,
  authorizationPath,
} from "../../packages/contracts/video.js";
import { request as httpRequest } from "node:http";
import { isMaterialRoute, serveMaterials } from "./materials-page.js";
import { isCrm, serveCrm } from "./crm-page.js";
import { serveSettings, settingsRoute } from "./admin-settings-page.js";
import { isAuthorClient, proxyAuthorClient } from "./author-client-proxy.js";
import { serveDelegation } from "./delegation-page.js";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { fetchSample } from "../../packages/contracts/stand.js";

import { unavailable } from "./unavailable.js";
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
  serveMobilePrototype,
} from "./mobile-prototype-page.js";

const handleRequest: RequestListener = (req, res) => {
  localRequest.run(allowLocalRoles(req), () => serve(req, res));
};
// The routes below read the address as written, the calls behind them as resolved. An
// address with a step up could pass as one page and reach another operation.
const steps = /(?:^|[/\\])(?:\.|%2e){1,2}(?:[/\\#]|$)/i;
const serve: RequestListener = (req, res) => {
  if (steps.test((req.url ?? "").split("?")[0] ?? "")) {
    res.writeHead(404).end();
    return;
  }
  if (req.url === recordForm || req.url === reportsPath) {
    serveReports(req, res).catch(() => unavailable(res));
    return;
  }
  const role = req.url?.split("?")[0] === "/local-roles.js";
  if (req.url?.startsWith("/mobile-prototype.js") && !verificationEnabled) {
    res.writeHead(404).end();
    return;
  }
  if (!role && serveAsset(req, res)) return;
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
    serveRun(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.method === "GET" && req.url?.startsWith("/materials/")) {
    redirectFormerLesson(req.url.slice("/materials/".length), res).catch(() =>
      unavailable(res),
    );
    return;
  }
  if (isAuthorClient(req.url)) {
    proxyAuthorClient(req, res).catch(() => res.destroy());
    return;
  }
  if (req.url === diagnosticsPath || req.url === "/author/diagnostics") {
    serveDiagnostics(req, res).catch(() => unavailable(res));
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
    serveEvents(req, res).catch(() => unavailable(res));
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
  if (isCrm(req)) {
    serveCrm(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.method === "POST" && req.url === appOpenPath) {
    proxyAppOpen(req, res).catch(() => unavailable(res));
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
  if (clubPreviewRoute.test((req.url ?? "").split("?")[0] ?? "")) {
    serveClubPreview(req, res).catch(() => unavailable(res));
    return;
  }
  if (
    req.url?.startsWith("/communities/") ||
    /^\/club(?:[/?]|$)/.test(req.url ?? "") ||
    req.url?.startsWith("/api/v1/community/")
  ) {
    serveCommunity(req, res).catch(() => unavailable(res));
    return;
  }
  if (isWorkshop(req.url)) {
    serveWorkshop(req, res).catch(() => unavailable(res));
    return;
  }
  if (isFunnelRoute(req)) {
    serveFunnels(req, res).catch(() =>
      unavailable(res, JSON.stringify({ error: "unavailable" }), {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      }),
    );
    return;
  }
  if (
    /^\/(?:club-terms(?:\/\d+)?|offers(?:\/[^/?]+)?|orders(?:\/[a-f0-9-]{36})?|checkout|author\/payments|api\/v1\/commerce\/(?:orders\/[a-f0-9-]{36}\/(?:status|club-agreement)|club-terms\/(?:current|\d+)|subscription\/(?:cancel|accept|refuse)|offers\/[a-f0-9-]{36}(?:\/purchase-terms)?|[^/?]+)|billing\/tbank\/notification|integrations\/payments\/(?:test|prodamus))$/.test(
      (req.url ?? "").split("?")[0] ?? "",
    )
  ) {
    serveCommerce(req, res).catch(() =>
      unavailable(res, "Оплата временно недоступна"),
    );
    return;
  }
  if (req.url?.startsWith("/recordings/")) {
    serveRecording(req, res).catch(() => unavailable(res));
    return;
  }
  if (/^\/(?:api\/v1\/)?(?:courses|lessons)(?:$|[/?])/.test(req.url ?? "")) {
    serveCourses(req, res).catch(() =>
      unavailable(res, "Программы временно недоступны"),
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
        timeout: 15000,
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
    upstream.on("error", () => unavailable(res));
    upstream.on("timeout", () => upstream.destroy(new Error("Timed out")));
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
    return;
  }
  if (isAuthoringRoute(req)) {
    serveAuthoring(req, res).catch(() =>
      unavailable(res, "Кабинет автора временно недоступен", {
        "Cache-Control": "no-store",
      }),
    );
    return;
  }
  if (isMaterialRoute(req)) {
    serveMaterials(req, res).catch(() =>
      unavailable(res, "Материалы временно недоступны", {
        "Cache-Control": "no-store",
      }),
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
  if (role) {
    if (!localRequest.getStore() || !serveAsset(req, res))
      res.writeHead(404).end();
    return;
  }
  if (isAccountApiRoute(req)) {
    proxyAccountApi(req, res).catch(() => res.destroy());
    return;
  }
  if (req.method === "GET" && req.url?.split("?")[0] === "/") {
    serveHome(req, res).catch(() =>
      unavailable(res, "Кабинет временно недоступен"),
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
    .catch(() => unavailable(res, "Стенд временно недоступен"));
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
if (!process.env.SCENARIO_CHILD) {
  // Answer the requests already taken and leave before Docker kills the process.
  process.once("SIGTERM", () => {
    webServer.keepAliveTimeout = 1;
    webServer.close();
    setTimeout(() => process.exit(0), 8000).unref();
  });
  webServer.listen(port, port === 0 ? "127.0.0.1" : undefined, () => {
    const address = webServer.address();
    if (address && typeof address === "object") {
      console.log(`Web listening on ${address.port}`);
    }
  });
}
