import { libraryPath } from "../../packages/contracts/club-library.js";
import {
  feedPath,
  reportPath,
  contactPath,
} from "../../packages/contracts/event-feed.js";
import { clubPlansFor, months } from "../../packages/contracts/commerce.js";
import { materialPath } from "../../packages/contracts/materials.js";
import { reportsPath } from "../../packages/contracts/check-reports.js";
import { diagnosticsPath } from "../../packages/contracts/diagnostics.js";
import { supportPath } from "../../packages/contracts/support.js";
import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  attachmentChunk,
  clubContents,
  publishedView,
} from "../../packages/contracts/author-api.js";
import {
  funnelPath,
  funnelMediaPath,
} from "../../packages/contracts/funnels.js";
import type { Dispatch } from "./modules/delegation/index.js";
import { activeClubAccounts } from "./modules/access/index.js";
import { handleEvents, handleReport } from "./modules/activity/index.js";
import { handleCrm } from "./modules/crm/index.js";
import { crmPath } from "../../packages/contracts/crm.js";
import {
  handleFunnels,
  knownSource,
  peopleNamed,
} from "./modules/funnels/index.js";
import { handleCommerce, handleSupport } from "./modules/commerce/index.js";
import {
  handleCourses,
  coursesReady,
  courseUsages,
  resourcePublished,
  publicationTopics,
  publicationCourses,
  supportMaterials,
} from "./modules/catalogue/index.js";
import { handleMaterials } from "./modules/materials/index.js";
import { handleDiagnostics, handleReports } from "./modules/stand/index.js";

// A client selects a typed operation, never an HTTP path, session or target host.
// Invoke the same application handlers as the cabinet, without another network hop.
export const dispatchAuthorCall: Dispatch = async (
  call,
  authorize,
  plansKnown,
) => {
  function request(path: string, body?: unknown, operation?: string) {
    const headers = new Headers();
    if (body !== undefined) headers.set("content-type", "application/json");
    if (operation) headers.set("idempotency-key", operation);
    return authorize(
      new Request("http://127.0.0.1" + path, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
  }
  const commerce = (path: string, body?: unknown) =>
    handleCommerce(
      request("/api/v1/commerce/" + path, body),
      knownSource,
      coursesReady,
      peopleNamed,
      // The warning is for the person who opens the page of an offer.
      () => Promise.resolve(null),
    );
  /** The client reads the reply strictly. A document or an order cannot be shown in part, so one
   *  with a term it does not know is refused by name. */
  async function readable(reply: Promise<Response>) {
    const response = await reply;
    if (!response.ok) return response;
    const view = await response.text();
    let needed = 1;
    JSON.parse(view, (key, value: unknown) => {
      const term = months.nullable().safeParse(value);
      if (key === "months" && term.success)
        needed = Math.max(needed, clubPlansFor(term.data));
      return value;
    });
    return needed > plansKnown
      ? Response.json({ error: "client_update_required" }, { status: 409 })
      : new Response(view, response);
  }
  const report = (path: string) =>
    handleReport(request(path), activeClubAccounts);
  async function catalogue(path: string, shape: z.ZodType) {
    const response = await handleCourses(request("/api/v1/courses" + path));
    return response.ok
      ? Response.json(shape.parse(await response.json()))
      : response;
  }
  switch (call.tool) {
    case "programme":
      if (call.command.action === "published")
        return catalogue("?published=1", publishedView);
      return handleCourses(request("/api/v1/courses", call.command));
    case "attachments": {
      const cmd = call.command;
      const response =
        cmd.action === "material"
          ? await handleMaterials(
              request(
                materialPath + "/" + cmd.materialId + "/assets/" + cmd.assetId,
              ),
              courseUsages,
            )
          : await handleFunnels(
              publicationTopics,
              request(funnelMediaPath + cmd.assetId),
              publicationCourses,
            );
      if (!response.ok) return response;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (cmd.offset >= bytes.length)
        return Response.json({ error: "invalid_offset" }, { status: 400 });
      const end = cmd.offset + attachmentChunk;
      return Response.json({
        assetId: cmd.assetId,
        mime: response.headers.get("content-type"),
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        offset: cmd.offset,
        nextOffset: end < bytes.length ? end : null,
        data: bytes.subarray(cmd.offset, end).toString("base64"),
      });
    }
    case "material_draft":
      if (call.command.action === "library")
        return handleCourses(request("/api/v1/courses/knowledge?author=1"));
      return handleMaterials(
        request(materialPath, call.command),
        courseUsages,
        resourcePublished,
      );
    case "club":
      switch (call.command.action) {
        case "components":
        case "bundles":
        case "uploadBundle":
        case "previewBundle":
        case "publishBundle":
        case "hideBundle":
          return handleCourses(request(libraryPath + "/author", call.command));
      }
      if (
        call.command.action === "resources" ||
        call.command.action === "saveResource" ||
        call.command.action === "publishResource" ||
        call.command.action === "hideResource"
      )
        return handleCourses(
          request("/api/v1/courses/resources", call.command),
        );
      if (call.command.action === "contents")
        return catalogue("/club", clubContents);
      return handleCourses(
        request("/api/v1/courses/club/guides", call.command),
      );
    case "funnel":
      return handleFunnels(
        publicationTopics,
        request(funnelPath, call.command),
        publicationCourses,
      );
    case "support":
      const reply = handleSupport(
        request(supportPath, call.command),
        supportMaterials,
      );
      return call.command.action === "read" ? readable(reply) : reply;
    case "sales": {
      const cmd = call.command;
      switch (cmd.action) {
        case "clubTerms":
          return readable(commerce("club-terms"));
        case "setClubTerms":
          return commerce("club-terms", cmd.document);
        case "clubSales":
          return commerce("club-sales?plans=" + plansKnown);
        case "setClubSales":
          return commerce("club-sales?plans=" + plansKnown, cmd.plan);
        case "enrollment":
          return commerce("club-enrollment");
        case "setEnrollment":
          return commerce("club-enrollment", cmd.plan);
        case "offers":
          return commerce("offers?enrollment=1&plans=" + plansKnown);
        case "publishOffer":
          return commerce("offers", cmd.offer);
        case "tariff":
          return commerce("tariffs", cmd.tariff);
        case "setTerms":
          return commerce("offers/" + cmd.offer + "/purchase-terms", {
            edition: cmd.edition,
            terms: cmd.terms,
          });
        case "payments":
          return commerce("payments");
        case "courseSales":
          return commerce("course-sales");
        case "setCourseSales":
          return commerce("course-sales", {
            course: cmd.course,
            selling: cmd.selling,
          });
        case "setMemberSales":
          return commerce("course-sales", {
            offer: cmd.offer,
            members: cmd.members,
          });
        case "personalLinks":
          return commerce("personal-links?plans=" + plansKnown);
        case "createPersonalLink":
          return commerce("personal-links", cmd.link);
        case "disablePersonalLink":
          return commerce("personal-links/disable?plans=" + plansKnown, {
            link: cmd.link,
          });
      }
    }
    case "enrollment": {
      const cmd = call.command;
      if (cmd.action === "people")
        return handleCrm(request(crmPath, { ...cmd, action: "waitlist" }));
      return commerce("club-windows", cmd);
    }
    case "analytics": {
      const cmd = call.command;
      switch (cmd.action) {
        case "events": {
          const q = new URLSearchParams();
          if (cmd.after !== undefined) q.set("after", cmd.after);
          if (cmd.limit !== undefined) q.set("limit", String(cmd.limit));
          return handleEvents(request(feedPath + "?" + q.toString()));
        }
        case "report":
          return report(reportPath);
        case "contact":
          return report(contactPath + "?contact=" + cmd.contact);
        default:
          return handleCrm(request(crmPath, cmd));
      }
    }
    case "settings":
      if (call.command.action === "announcements")
        return handleCourses(request("/api/v1/courses/announcements"));
      if (call.command.action === "reminder")
        return handleCourses(
          request("/api/v1/courses/live/" + call.command.id + "/reminder", {
            enabled: call.command.enabled,
          }),
        );
      break;
    case "checks": {
      const cmd = call.command;
      switch (cmd.action) {
        case "diagnostics":
          return handleDiagnostics(request(diagnosticsPath));
        case "reports":
          return handleReports(request(reportsPath));
        case "record":
          return handleReports(request(reportsPath, cmd.report));
      }
    }
  }
  return Response.json({ error: "unsupported_operation" }, { status: 400 });
};
