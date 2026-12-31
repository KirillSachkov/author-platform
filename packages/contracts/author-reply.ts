import { parseLibraryReply } from "./club-library.js";
import { z } from "zod";
import { libraryView } from "./learning.js";
import {
  attachmentChunk,
  clubContents,
  publishedView,
  type AuthorCall,
} from "./author-api.js";
import { authorContext } from "./delegation.js";
import { currentConnection, operationLog } from "./author-connections.js";
import { parseCommandReply, delegatedRequestTimeout } from "./command-reply.js";
import { mediaBytes } from "./communications.js";
import { resourceWorkspace, resourceRecord } from "./resources.js";
import { parseGuideReply } from "./club-guides.js";
import { parseFunnelReply } from "./funnels.js";
import { courseSales, clubSales, offer, methods, payment } from "./commerce.js";
import { personalLink, personalLinks } from "./personal-links.js";
import { clubEdition } from "./club-agreement.js";
import { enrollmentSettings, enrollmentView } from "./club-enrollment.js";
import { announcementFeed } from "./announcements.js";
import { activityPage, salesReport } from "./analytics.js";
import { crmViews } from "./crm.js";
import { parseClubWindowsReply } from "./club-windows.js";
import { storedReports } from "./check-reports.js";
import { diagnostics } from "./diagnostics.js";

const success = z.strictObject({ ok: z.literal(true) });
const identifier = z.strictObject({ id: z.uuid() });
const refusal = z.strictObject({ error: z.string().regex(/^[a-z_]{1,64}$/) });
const envelope = z.strictObject({
  status: z.int().min(200).max(599),
  view: z.unknown(),
});
const catalog = z.strictObject({
  offers: z.array(offer),
  methods: z.array(methods),
  enrollment: enrollmentView,
});
export function authorCallTimeout(call: AuthorCall) {
  if (call.tool === "author_context") return 5000;
  return delegatedRequestTimeout(call.command.action, call.tool);
}
type Result = { status: number; view: Record<string, unknown> };
export function parseAuthorReply(call: AuthorCall, raw: unknown): Result {
  const { status, view } = envelope.parse(raw);
  if (status !== 200) {
    if (status < 400) throw new Error("Missing operation result");
    const denied = refusal.safeParse(view);
    if (denied.success) return { status, view: denied.data };
    if (call.tool !== "material_draft" || call.command.action === "library")
      throw new Error("Unexpected failure");
  }
  const ok = (data: Record<string, unknown>) => ({ status, view: data });
  switch (call.tool) {
    case "author_context":
      return ok(authorContext.parse(view));
    case "attachments": {
      const cmd = call.command;
      const item = z
        .strictObject({
          assetId: z.literal(cmd.assetId),
          mime: z
            .string()
            .regex(/^(?:application|image|text|video)\/[a-z0-9+.-]+$/),
          bytes: z.int().positive().max(mediaBytes),
          sha256: z.hash("sha256"),
          offset: z.literal(cmd.offset),
          nextOffset: z.int().positive().nullable(),
          data: z
            .base64()
            .min(4)
            .max((attachmentChunk * 4) / 3),
        })
        .parse(view);
      const end = Math.min(item.bytes, cmd.offset + attachmentChunk);
      if (
        item.nextOffset !== (end < item.bytes ? end : null) ||
        atob(item.data).length !== end - cmd.offset
      )
        throw new Error("Different attachment range");
      return ok(item);
    }
    case "material_draft":
      if (call.command.action === "library") return ok(libraryView.parse(view));
      return parseCommandReply("material", call.command, raw);
    case "programme":
      if (call.command.action === "published")
        return ok(publishedView.parse(view));
      return parseCommandReply("programme", call.command, raw);
    case "support":
      return parseCommandReply("support", call.command, raw);
    case "club":
      switch (call.command.action) {
        case "components":
        case "bundles":
        case "uploadBundle":
        case "previewBundle":
        case "publishBundle":
        case "hideBundle":
          return ok(parseLibraryReply(call.command, view));
      }
      if (call.command.action === "contents")
        return ok(clubContents.parse(view));
      if (call.command.action === "resources")
        return ok(resourceWorkspace.parse(view));
      if (
        call.command.action === "saveResource" ||
        call.command.action === "publishResource" ||
        call.command.action === "hideResource"
      )
        return ok(resourceRecord.parse(view));
      return parseGuideReply(call.command, raw);
    case "funnel":
      return parseFunnelReply(call.command, raw);
    case "sales": {
      const cmd = call.command;
      switch (cmd.action) {
        case "offers":
          return ok(catalog.parse(view));
        case "payments":
          return ok({ payments: z.array(payment).parse(view) });
        case "courseSales":
          return ok({ courses: courseSales.parse(view) });
        case "clubTerms":
          return ok({ document: clubEdition.nullable().parse(view) });
        case "setClubTerms":
          return ok(
            z
              .strictObject({ edition: z.literal(cmd.document.edition) })
              .parse(view),
          );
        case "clubSales":
          return ok(clubSales.parse(view));
        case "setClubSales": {
          const actual = clubSales.parse(view);
          const { quarter = actual.quarter } = cmd.plan;
          const expected = clubSales.parse({
            ...cmd.plan,
            ...(quarter === undefined ? {} : { quarter }),
            revision: cmd.plan.revision + 1,
          });
          if (JSON.stringify(actual) !== JSON.stringify(expected))
            throw new Error("Different sales plan");
          return ok(actual);
        }
        case "enrollment":
          return ok(enrollmentSettings.parse(view));
        case "setEnrollment": {
          const actual = enrollmentSettings.parse(view);
          if (
            actual.revision !== cmd.plan.revision + 1 ||
            actual.mode !== cmd.plan.mode ||
            !!actual.window !== !!cmd.plan.window ||
            (cmd.plan.window &&
              actual.window &&
              (cmd.plan.window.mode !== actual.window.mode ||
                Date.parse(cmd.plan.window.startsAt) !==
                  Date.parse(actual.window.startsAt) ||
                Date.parse(cmd.plan.window.endsAt) !==
                  Date.parse(actual.window.endsAt)))
          )
            throw new Error("Different enrollment plan");
          return ok(actual);
        }
        case "publishOffer":
          return ok(identifier.parse(view));
        case "tariff":
          return ok(
            z.strictObject({ id: z.literal(cmd.tariff.id) }).parse(view),
          );
        case "personalLinks":
          return ok(personalLinks.parse(view));
        case "createPersonalLink":
          return ok(
            personalLink
              .extend({
                request: z.literal(cmd.link.id),
                amount: z.literal(cmd.link.amount),
              })
              .parse(view),
          );
        case "disablePersonalLink":
          return ok(
            personalLink
              .extend({
                id: z.literal(cmd.link),
                disabledAt: z.iso.datetime(),
              })
              .parse(view),
          );
        case "setTerms":
        case "setCourseSales":
        case "setMemberSales":
          return ok(success.parse(view));
      }
    }
    case "enrollment":
      return ok(
        call.command.action === "people"
          ? crmViews.waitlist.parse(view)
          : parseClubWindowsReply(call.command, view),
      );
    case "settings": {
      switch (call.command.action) {
        case "connection":
          return ok(currentConnection.parse(view));
        case "history":
          return ok(z.strictObject({ history: operationLog }).parse(view));
        case "disconnect":
          return ok(success.parse(view));
        case "announcements":
          return ok(announcementFeed.parse(view));
        case "reminder":
          return ok(
            z
              .strictObject({ enabled: z.literal(call.command.enabled) })
              .parse(view),
          );
      }
    }
    case "analytics": {
      switch (call.command.action) {
        case "events":
        case "contact":
          return ok(activityPage.parse(view));
        case "report":
          return ok(salesReport.parse(view));
        default:
          return ok(crmViews[call.command.action].parse(view));
      }
    }
    case "checks": {
      const cmd = call.command;
      switch (cmd.action) {
        case "reports":
          return ok({ reports: storedReports.parse(view) });
        case "diagnostics":
          return ok(diagnostics.parse(view));
        case "record":
          return ok(success.parse(view));
      }
    }
  }
}
