import { diagnosticsPath } from "../../packages/contracts/diagnostics.js";
import { activeClubAccounts, clubRights } from "./modules/access/index.js";
import { handleEvents, handleReport } from "./modules/activity/index.js";
import { feedPath, eventRoutes } from "../../packages/contracts/event-feed.js";
const events = toNodeHandler((request: Request) =>
  new URL(request.url).pathname === feedPath
    ? handleEvents(request)
    : handleReport(request, activeClubAccounts),
);
import { supportPath } from "../../packages/contracts/support.js";
import { crmPath } from "../../packages/contracts/crm.js";
import { handleCrm } from "./modules/crm/index.js";
const crm = toNodeHandler(handleCrm);
import { appOpenPath } from "../../packages/contracts/telegram-profile.js";
const appOpens = toNodeHandler(handleAppOpen);
import { handleCommunity } from "./modules/community/index.js";
const communities = toNodeHandler((request: Request) =>
  handleCommunity(request, recordRosterJoin),
);
import {
  funnelPath,
  funnelBotPath,
  funnelMediaId,
} from "../../packages/contracts/funnels.js";
import {
  handleAppOpen,
  handleFunnels,
  knownSource,
  peopleNamed,
} from "./modules/funnels/index.js";
import {
  handleCommerce,
  handleCommunityInvitation,
  handleSupport,
} from "./modules/commerce/index.js";
import { communityInvitationPath } from "../../packages/contracts/community.js";
const communityInvitation = toNodeHandler(handleCommunityInvitation);
import {
  handleCourses,
  coursesReady,
  courseUsages,
  resourcePublished,
  publicationTopics,
  publicationCourses,
  supportMaterials,
  providerAuthorization,
} from "./modules/catalogue/index.js";
import {
  webhookPath,
  authorizationPath,
} from "../../packages/contracts/video.js";
import { videoWebhook, handleMaterials } from "./modules/materials/index.js";
import {
  createServer,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import { shareReads } from "../../packages/runtime/request-reads.js";
import { drainOnStop } from "../../packages/runtime/shutdown.js";
import { reportsPath } from "../../packages/contracts/check-reports.js";
import {
  getStandSample,
  handleDiagnostics,
  handleReports,
} from "./modules/stand/index.js";

import { toNodeHandler } from "better-auth/node";
import { handleIdentity } from "./modules/identity/index.js";

import {
  handleDelegation,
  revokeAgentsSince,
} from "./modules/delegation/index.js";
const funnels = toNodeHandler((request: Request) =>
  handleFunnels(publicationTopics, request, publicationCourses),
);
const authorize = toNodeHandler(providerAuthorization);
const webhook = toNodeHandler(videoWebhook);
const materials = toNodeHandler((request: Request) =>
  handleMaterials(request, courseUsages, resourcePublished),
);
const courses = toNodeHandler(handleCourses);
import { dispatchAuthorCall } from "./owner-commands.js";
const delegation = toNodeHandler((request: Request) =>
  handleDelegation(request, dispatchAuthorCall),
);
const commerce = toNodeHandler((request: Request) =>
  handleCommerce(request, knownSource, coursesReady, peopleNamed, freeClubFor),
);
const support = toNodeHandler((request: Request) =>
  handleSupport(request, supportMaterials),
);
import { localRolePath } from "../../packages/contracts/local-roles.js";
import { handleLocalRole } from "./modules/stand/index.js";
const localRole = toNodeHandler(handleLocalRole);
import { prepareAccountMerge } from "./combine-accounts.js";
const identity = toNodeHandler((request: Request) =>
  handleIdentity(
    request,
    prepareAccountMerge,
    async (account) => (await clubRights(account)).active,
    revokeAgentsSince,
    {
      claim: claimRosterPlace,
      release: releaseRosterPlace,
    },
  ),
);
const reports = toNodeHandler(handleReports);
import { formerLessonPath } from "../../packages/contracts/transfer-entry.js";
import {
  claimRosterPlace,
  formerLessonFor,
  freeClubFor,
  recordRosterJoin,
  releaseRosterPlace,
} from "./modules/transfer/index.js";
function unavailable(res: ServerResponse) {
  if (res.headersSent) res.destroy();
  else
    res
      .writeHead(503, { "Content-Type": "application/json" })
      .end(JSON.stringify({ error: "unavailable" }));
}
const serve: RequestListener = (req, res) => {
  if (req.method === "GET" && req.url?.startsWith(formerLessonPath)) {
    res.setHeader("Cache-Control", "private, no-store");
    formerLessonFor(req.url.slice(formerLessonPath.length))
      .then((lesson) => {
        if (!lesson) res.writeHead(404).end();
        else
          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(lesson));
      })
      .catch(() => unavailable(res));
    return;
  }
  if (req.url === reportsPath) {
    res.setHeader("cache-control", "private, no-store");
    reports(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.url?.startsWith("/internal/scenarios/")) {
    if (
      process.env.PLATFORM_SCENARIOS !== "local" ||
      process.env.STAND_TLS === "1" ||
      process.env.SCENARIO_CHILD
    ) {
      res.writeHead(404).end();
      return;
    }
    import("./modules/stand/index.js")
      .then(({ serveScenario }) => serveScenario(req, res))
      .catch(() =>
        res.headersSent
          ? res.destroy()
          : res
              .writeHead(503)
              .end("Не удалось подготовить прогон. Вернись в меню проверки."),
      );
    return;
  }
  if (
    /^\/(?:internal\/community\/(?:join|managed)$|api\/v1\/community\/)/.test(
      req.url ?? "",
    )
  ) {
    res.setHeader("Cache-Control", "no-store");
    communities(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.url === communityInvitationPath) {
    res.setHeader("Cache-Control", "no-store");
    communityInvitation(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.url === diagnosticsPath) {
    res.setHeader("Cache-Control", "private, no-store");
    toNodeHandler(handleDiagnostics)(req, res).catch(() => unavailable(res));
    return;
  }
  if (eventRoutes.includes(req.url?.split("?")[0] ?? "")) {
    res.setHeader("Cache-Control", "private, no-store");
    events(req, res).catch(() => unavailable(res));
    return;
  }
  if (req.url === crmPath || req.url === appOpenPath) {
    res.setHeader("Cache-Control", "private, no-store");
    (req.url === crmPath ? crm : appOpens)(req, res).catch(() =>
      unavailable(res),
    );
    return;
  }
  const funnel =
    req.url === funnelPath ||
    !!funnelMediaId(req.url) ||
    req.url?.startsWith(funnelBotPath);
  const payment =
    /^\/(?:api\/v1\/commerce\/|billing\/tbank\/notification$|integrations\/payments\/)/.test(
      req.url ?? "",
    );
  const delegated = req.url?.startsWith("/api/v1/delegation/");
  const material = /^\/api\/v1\/materials(?:$|\/)/u.test(req.url ?? "");
  const course = /^\/api\/v1\/(?:courses|lessons)(?:$|[/?])/u.test(
    req.url ?? "",
  );
  if (
    req.url === supportPath ||
    funnel ||
    payment ||
    course ||
    req.url === authorizationPath ||
    req.url === webhookPath ||
    material ||
    delegated ||
    /^\/api\/v1\/(?:auth\/|account(?:$|\/contact\/)|author$)/u.test(
      req.url ?? "",
    )
  ) {
    res.setHeader("Cache-Control", "no-store");
    (req.url === supportPath
      ? support
      : funnel
        ? funnels
        : payment
          ? commerce
          : req.url === authorizationPath
            ? authorize
            : req.url === webhookPath
              ? webhook
              : course
                ? courses
                : material
                  ? materials
                  : delegated
                    ? delegation
                    : req.url === localRolePath
                      ? localRole
                      : identity)(req, res).catch(() => unavailable(res));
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
};
// A command reads afresh around its writes. Only a page shares what it has read.
export const apiServer = createServer((req, res) =>
  req.method === "GET" ? shareReads(() => serve(req, res)) : serve(req, res),
);
if (!process.env.SCENARIO_CHILD) {
  drainOnStop(apiServer);
  apiServer.listen(8080);
}
