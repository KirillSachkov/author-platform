import { announcementPlan } from "./announcements.js";
export { announcementPlan };
import { liveFeed } from "./live.js";
import {
  supportTimeout,
  supportResults,
  type SupportCommand,
} from "./support.js";
import { z } from "zod";
import { draft, type MaterialCommand } from "./materials.js";
import {
  course,
  courseSummary,
  lessonInfo,
  type ProgrammeCommand,
} from "./programmes.js";
import { annotationDraft, annotationSaved } from "./video-annotations.js";
import { parseVideoResponse } from "./video-result.js";

const route = z.string().regex(/^\/(?!\/)[a-zA-Z0-9/#_-]+$/);
const usage = z.strictObject({ title: z.string(), route });
const summary = usage.extend({ id: z.uuid() });
const fragment = z.strictObject({
  blockId: z.uuid(),
  before: z.string().nullable(),
  text: z.string(),
  after: z.string().nullable(),
});
const edited = z.strictObject({ draft });
const materialResults = {
  video_annotations: annotationDraft,
  video_annotations_save: annotationSaved,
  create: summary.extend({ draft }),
  search: z.strictObject({
    matches: z.array(summary.extend({ fragments: z.array(fragment) })),
  }),
  read: z.strictObject({
    draft,
    publication: lessonInfo,
    detached: z.array(z.strictObject({ id: z.uuid(), filename: z.string() })),
    variants: z.array(
      z.strictObject({ id: z.uuid(), block: z.uuid(), filename: z.string() }),
    ),
    courses: z.array(usage),
    route,
    usages: z.array(usage),
  }),
  upload: z.strictObject({ assetId: z.uuid() }),
  rename: edited,
  removeResource: edited,
  append: edited,
  edit: edited,
  move: edited,
};
const programmeResults = {
  live: liveFeed,
  reviewAnnouncement: announcementPlan,
  announce: z.strictObject({ id: z.uuid() }),
  pinAnnouncement: z.strictObject({ ok: z.literal(true) }),
  create: course,
  rename: course,
  cover: course,
  save: course,
  publishProgramme: course,
  list: z.strictObject({ courses: z.array(courseSummary) }),
  read: z.strictObject({ course, materials: z.array(lessonInfo) }),
  addLesson: z.strictObject({ materialId: z.uuid(), route }),
  syncVideoPrivacy: z.strictObject({ ok: z.literal(true) }),
  publishLessons: z.strictObject({ ok: z.literal(true) }),
};
const envelope = z.strictObject({
  status: z.int().min(100).max(599),
  view: z.unknown(),
});
const failure = z.strictObject({
  error: z.enum([
    "invalid_command",
    "json_required",
    "sign_in_required",
    "author_required",
    "not_found",
    "invalid_image",
    "cover_exists",
    "unknown_material",
    "programme_conflict",
    "edition_conflict",
    "confirm_public_resources",
    "unavailable",
    "embed_privacy_unconfirmed",
  ]),
});
const failureUnverified = z.strictObject({
  error: z.literal("viewer_session_unverified"),
});
const conflict = edited.extend({ error: z.literal("block_conflict") });

export function delegatedRequestTimeout(action?: string, operation?: string) {
  if (operation === "support") return supportTimeout(action);
  if (
    action === "publishLessons" ||
    action === "syncVideoPrivacy" ||
    // Telegram answers every message of the trial before the reply.
    action === "testMessages"
  )
    return 35000;
  return action?.startsWith("video_") ? 20000 : 5000;
}

export function parseCommandReply(
  operation: "material" | "programme" | "support",
  command: MaterialCommand | ProgrammeCommand | SupportCommand,
  raw: unknown,
) {
  const { status, view } = envelope.parse(raw);
  const action = command.action;
  if (operation === "support" && status !== 200)
    return {
      status,
      view: z
        .strictObject({ error: z.string().regex(/^[a-z_]{1,64}$/) })
        .parse(view),
    };
  if (
    operation === "material" &&
    action.startsWith("video_") &&
    (status !== 200 || !(action in materialResults))
  ) {
    return { status, view: parseVideoResponse(status, view, action) };
  }
  if (
    operation === "programme" &&
    action === "publishLessons" &&
    status === 409
  )
    return { status, view: z.union([failureUnverified, failure]).parse(view) };
  if (status !== 200) {
    const schema =
      status === 409 && operation === "material" && action === "edit"
        ? conflict
        : failure;
    return { status, view: schema.parse(view) };
  }
  return { status, view: parseCommandSuccess(operation, action, view) };
}

export function parseCommandSuccess(
  operation: "material" | "programme" | "support",
  action: string,
  view: unknown,
) {
  const schemas: Record<
    string,
    z.ZodType<Record<string, unknown>>
  > = operation === "material"
    ? materialResults
    : operation === "support"
      ? supportResults
      : programmeResults;
  const schema = schemas[action];
  if (!schema) throw new TypeError("Unknown operation");
  return schema.parse(view);
}
