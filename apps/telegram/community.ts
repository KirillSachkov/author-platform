import { z } from "zod";
type Call = (method: string, body: Record<string, unknown>) => Promise<unknown>;
const admin = z.object({
  status: z.literal("administrator"),
  can_invite_users: z.literal(true),
});
const present = z.object({
  status: z.enum(["creator", "administrator", "member", "restricted"]),
  is_member: z.literal(true).optional(),
  user: z.object({ first_name: z.string() }),
});
/** Telegram read the request and refused it: nothing has been done. */
export class TelegramRefusal extends Error {}
/** Names the newcomer, so that Telegram tells them about the message. */
async function greet(call: Call, chat: string, person: string) {
  let member: unknown;
  try {
    member = await call("getChatMember", { chat_id: chat, user_id: person });
  } catch {
    // Nothing is written yet, so the greeting may be repeated.
    return { state: "unavailable" };
  }
  const found = present.safeParse(member);
  if (
    !found.success ||
    (found.data.status === "restricted" && !found.data.is_member)
  )
    return { state: "outside" };
  const name = found.data.user.first_name;
  const hello = "Привет, ";
  const welcome = "Добро пожаловать в клуб.";
  const start = `${hello}${name}!\n`;
  const sent = await call("sendMessage", {
    chat_id: chat,
    text: start + welcome,
    entities: [
      {
        type: "text_mention",
        offset: hello.length,
        length: name.length,
        user: { id: Number(person), is_bot: false, first_name: name },
      },
      { type: "bold", offset: start.length, length: welcome.length },
    ],
  }).catch((error: unknown) => {
    // Too many messages in this group, for example.
    if (error instanceof TelegramRefusal) return null;
    throw error;
  });
  return {
    state: "member",
    greeted: z.object({ message_id: z.number() }).safeParse(sent).success,
  };
}
async function administers(call: Call, bot: string, chat: string) {
  const own = await call("getChatMember", { chat_id: chat, user_id: bot });
  return admin.safeParse(own).success;
}
export async function observeCommunity(
  call: Call,
  bot: string,
  chat: string,
  person: string,
) {
  const member = (user_id: string) =>
    call("getChatMember", { chat_id: chat, user_id });
  if (!(await administers(call, bot, chat))) return "unavailable";
  const current = z
    .object({
      status: z.enum([
        "creator",
        "administrator",
        "member",
        "restricted",
        "left",
        "kicked",
      ]),
      is_member: z.boolean().optional(),
    })
    .parse(await member(person));
  if (current.status === "left") return "outside";
  if (
    current.status === "kicked" ||
    (current.status === "restricted" && !current.is_member)
  )
    return "restricted";
  return "member";
}
import {
  communityCommand,
  inviteUrl,
} from "../../packages/contracts/community.js";
export async function communityOperation(
  call: Call,
  bot: string,
  command: z.infer<typeof communityCommand>,
) {
  if (command.action === "ready")
    return {
      state: (await administers(call, bot, command.chat))
        ? "member"
        : "unavailable",
    };
  const { chat, person, action } = command;
  if (command.action === "greet") return greet(call, chat, person);
  if (command.action === "approve") {
    if (command.expires <= Date.now() / 1000) return { state: "outside" };
    const approved = await call("approveChatJoinRequest", {
      chat_id: chat,
      user_id: person,
    });
    return { state: approved === true ? "requested" : "outside" };
  }
  const state = await observeCommunity(call, bot, chat, person);
  if (action === "remove" && state === "member") {
    if (
      (await call("unbanChatMember", { chat_id: chat, user_id: person })) !==
      true
    )
      return { state: "unavailable" };
    return {
      state: await observeCommunity(call, bot, chat, person),
      removed: true as const,
    };
  }
  if (
    action === "observe" ||
    (state !== "outside" &&
      !(state === "member" && action === "invite" && !chat.startsWith("-100")))
  )
    return { state };
  if (command.action !== "invite") return { state };
  const link = z.object({ invite_link: inviteUrl }).parse(
    await call("createChatInviteLink", {
      chat_id: chat,
      creates_join_request: true,
      expire_date: command.expires,
    }),
  );
  return { state, invite: link.invite_link };
}
