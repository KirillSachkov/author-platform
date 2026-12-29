import { z } from "zod";
export const approvalTimeoutMs = 10000;
/** `t.me/<bot>?start=community` stands in letters. It names the purpose and carries no right. */
export const communityStart = "community";
export const communityInvitationPath = "/internal/community/invitation";
const chat = z.string().regex(/^-\d{1,16}$/);
const person = z.string().regex(/^[1-9]\d{0,15}$/);
export const inviteUrl = z.string().regex(/^https:\/\/t\.me\/\+[\w-]+$/);
export const communityCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("remove"), chat, person }),
  z.object({ action: z.literal("observe"), chat, person }),
  z.object({ action: z.literal("ready"), chat }),
  z.object({ action: z.literal("greet"), chat, person }),
  z.object({
    action: z.literal("invite"),
    chat,
    person,
    expires: z.number().int(),
  }),
  z.object({ action: z.literal("approve"), chat, person, expires: z.number() }),
]);
export const communityResult = z.object({
  state: z.enum([
    "member",
    "outside",
    "restricted",
    "unavailable",
    "requested",
  ]),
  removed: z.literal(true).optional(),
  // Telegram accepted or refused the greeting in the group.
  greeted: z.boolean().optional(),
  invite: inviteUrl.optional(),
});
const memberStatus = z.object({
  status: z.enum([
    "creator",
    "administrator",
    "member",
    "restricted",
    "left",
    "kicked",
  ]),
  is_member: z.boolean().optional(),
  user: z.object({ id: z.number().int().positive() }),
});
export const membershipUpdate = z.object({
  chat: z.object({ id: z.number().int().negative() }),
  date: z.number().int().nonnegative(),
  old_chat_member: memberStatus,
  new_chat_member: memberStatus,
  invite_link: z.object({ invite_link: z.string().max(1024) }).optional(),
  via_join_request: z.boolean().optional(),
  via_chat_folder_invite_link: z.boolean().optional(),
});
export const joinRequest = z.object({
  date: z.number().int().nonnegative().optional(),
  chat: z.object({ id: z.number().int().negative() }),
  from: z.object({ id: z.number().int().positive(), is_bot: z.literal(false) }),
  invite_link: z.object({ invite_link: z.string() }).optional(),
});
export const communityVisitor = z.strictObject({ person });
export const communityInvitation = z.strictObject({
  format: z.literal("rich"),
  text: z.string().min(1).max(4096),
  buttons: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(64),
        url: z.url({ protocol: /^https$/ }),
      }),
    )
    .max(8),
});
export type CommunityInvitation = z.infer<typeof communityInvitation>;
export const communitySettings = z.object({
  introductions: z
    .record(
      z.string(),
      z.object({
        text: z.string().optional(),
        video: z.url({ protocol: /^https$/ }).optional(),
      }),
    )
    .default({}),
  targets: z
    .array(
      z.object({
        id: z.uuid().toLowerCase(),
        scope: z.union([z.uuid(), z.enum(["club", "course"])]),
        chat,
        title: z.string().min(1),
        kind: z.enum(["channel", "group"]),
      }),
    )
    .refine(
      (targets) =>
        new Set(targets.map((target) => target.id)).size === targets.length,
    )
    .default([]),
});
export const communityView = z.object({
  introduction: z
    .object({
      text: z.string().optional(),
      video: z.url({ protocol: /^https$/ }).optional(),
    })
    .nullable(),
  linked: z.boolean(),
  rows: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      kind: z.enum(["channel", "group"]),
      state: z.enum([
        "member",
        "requested",
        "outside",
        "restricted",
        "unavailable",
        "preparing",
      ]),
      url: z
        .string()
        .regex(/^https:\/\/t\.me\/c\/\d+\/1$/)
        .optional(),
    }),
  ),
});
