import { z } from "zod";
import { eventCursor, eventLimit } from "./event-feed.js";
import { mediaBytes } from "./communications.js";
import { crmCommands, waitlistQuery } from "./crm.js";
import { clubWindowsCommand } from "./club-windows.js";
import { resourceCommand } from "./resources.js";
import { libraryAuthorCommand } from "./club-library.js";
import { guideCommand } from "./club-guides.js";
import { supportCommand } from "./support.js";
import { clubEdition } from "./club-agreement.js";
import { authorFunnelCommand } from "./funnels.js";
import { programmeCommand, courseSummary } from "./programmes.js";
import { clubView } from "./club.js";

import { materialCommand } from "./materials.js";
import {
  offerInput,
  tariffCommand,
  courseSale,
  memberSale,
  editionInput,
  clubSales,
} from "./commerce.js";
import { disableLink, personalLinkCommand } from "./personal-links.js";
import { clubEnrollmentPlan } from "./club-enrollment.js";
import { report } from "./check-reports.js";

const action = <T extends string>(name: T) =>
  z.strictObject({ action: z.literal(name) });
// The catalogue screens use reader endpoints too. Project just the fields
// shown by the authoring views, excluding personal progress and purchases.
export const clubContents = clubView
  .pick({ items: true })
  .extend({ author: z.literal(true) });
export const publishedView = z.object({
  author: z.literal(true),
  courses: z.array(courseSummary),
});
export const authorMaterialCommand = z.discriminatedUnion("action", [
  ...materialCommand.options,
  action("library"),
]);
export const authorProgrammeCommand = z.discriminatedUnion("action", [
  ...programmeCommand.options,
  action("published"),
]);
export const authorGuideCommand = z.discriminatedUnion("action", [
  ...guideCommand.options,
  ...libraryAuthorCommand.options,
  ...resourceCommand.options,
  action("contents"),
]);
export const salesCommand = z.discriminatedUnion("action", [
  action("clubTerms"),
  action("setClubTerms").extend({ document: clubEdition }),
  action("clubSales"),
  action("setClubSales").extend({ plan: clubSales }),
  action("enrollment"),
  action("setEnrollment").extend({ plan: clubEnrollmentPlan }),
  action("offers"),
  action("publishOffer").extend({ offer: offerInput }),
  action("tariff").extend({ tariff: tariffCommand }),
  action("setTerms").extend({ offer: z.uuid(), ...editionInput.shape }),
  action("payments"),
  action("courseSales"),
  action("setCourseSales").extend(courseSale.shape),
  action("setMemberSales").extend(memberSale.shape),
  action("personalLinks"),
  action("createPersonalLink").extend({ link: personalLinkCommand }),
  action("disablePersonalLink").extend(disableLink.shape),
]);
/** The sales windows, the waitlist and the messages about them. */
export const enrollmentCommand = z.discriminatedUnion("action", [
  ...clubWindowsCommand.options,
  action("people").extend(waitlistQuery),
]);
export const analyticsCommand = z.discriminatedUnion("action", [
  action("events").extend({
    after: eventCursor.optional(),
    limit: eventLimit.optional(),
  }),
  action("report"),
  action("contact").extend({ contact: z.uuid() }),
  ...crmCommands,
]);
export const settingsCommand = z.discriminatedUnion("action", [
  action("connection"),
  action("announcements"),
  action("reminder").extend({
    id: z.uuid().toLowerCase(),
    enabled: z.boolean(),
  }),
  action("history"),
  action("disconnect").extend({ connectionId: z.uuid() }),
]);
export const checksCommand = z.discriminatedUnion("action", [
  action("diagnostics"),
  action("reports"),
  action("record").extend({
    report: report.safeExtend({
      channel: z.enum(["automatic", "browser", "external"]),
    }),
  }),
]);
export const attachmentChunk = 96 * 1024;
const attachment = {
  assetId: z.uuid().toLowerCase(),
  offset: z.int().nonnegative().max(mediaBytes).default(0),
};
export const attachmentCommand = z.discriminatedUnion("action", [
  action("material").extend({
    ...attachment,
    materialId: z.uuid().toLowerCase(),
  }),
  action("message").extend(attachment),
]);
export const authorCall = z.discriminatedUnion("tool", [
  z.strictObject({ tool: z.literal("author_context") }),
  z.strictObject({
    tool: z.literal("attachments"),
    command: attachmentCommand,
  }),
  z.strictObject({
    tool: z.literal("programme"),
    command: authorProgrammeCommand,
  }),
  z.strictObject({
    tool: z.literal("material_draft"),
    command: authorMaterialCommand,
  }),
  z.strictObject({ tool: z.literal("club"), command: authorGuideCommand }),
  z.strictObject({ tool: z.literal("funnel"), command: authorFunnelCommand }),
  z.strictObject({ tool: z.literal("support"), command: supportCommand }),
  z.strictObject({ tool: z.literal("sales"), command: salesCommand }),
  z.strictObject({ tool: z.literal("enrollment"), command: enrollmentCommand }),
  z.strictObject({ tool: z.literal("analytics"), command: analyticsCommand }),
  z.strictObject({ tool: z.literal("settings"), command: settingsCommand }),
  z.strictObject({ tool: z.literal("checks"), command: checksCommand }),
]);
export type AuthorCall = z.infer<typeof authorCall>;
