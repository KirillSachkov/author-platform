import { readSender } from "../../packages/contracts/telegram-profile.js";
import {
  botCommands,
  funnelEvent,
  type FunnelEvent,
} from "../../packages/contracts/funnels.js";
import { z } from "zod";
import { communityStart } from "../../packages/contracts/community.js";
import {
  transferStart,
  transferEntry,
} from "../../packages/contracts/transfer-entry.js";
import {
  telegramEvent,
  telegramMessageDate,
  type TelegramEvent,
} from "../../packages/contracts/telegram.js";

const person = z.object({
  id: z.number().int().positive(),
  is_bot: z.literal(false),
});
const chat = z.object({
  id: z.number().int().positive(),
  type: z.literal("private"),
});
const privateMessage = z.object({ chat, forward_origin: z.never().optional() });
const update = z.object({
  update_id: z.number().int().nonnegative(),
  message: privateMessage
    .extend({
      from: person,
      text: z.string(),
      date: telegramMessageDate.optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: person.extend({
        username: z.unknown().optional(),
        first_name: z.unknown().optional(),
      }),
      message: privateMessage,
      data: z.string(),
    })
    .optional(),
});
export function readUpdate(raw: unknown): TelegramEvent | FunnelEvent | null {
  const parsed = update.safeParse(raw);
  if (!parsed.success) return null;
  const {
    update_id: updateId,
    message,
    callback_query: callback,
  } = parsed.data;
  if (message && message.chat.id === message.from.id) {
    const telegramId = String(message.from.id);
    const entryTime =
      message.date === undefined ? {} : { messageDate: message.date };
    if (message.text === "/start")
      return { updateId, telegramId, action: "material", ...entryTime };
    if (message.text === "/subscribe")
      return { updateId, telegramId, action: "subscribe" };
    if (message.text === "/stop")
      return { updateId, telegramId, action: "unsubscribe" };
    if (message.text === "/waitlist")
      return { updateId, telegramId, action: "waitlist", step: "open" };
    const waitlist = /^\/start (?:waitlist|w_([a-z0-9_-]{1,29}))$/.exec(
      message.text,
    );
    if (waitlist)
      return {
        updateId,
        telegramId,
        action: "waitlist",
        step: "open",
        ...(waitlist[1] ? { source: waitlist[1] } : {}),
        ...entryTime,
      };
    const source = /^\/start f_([a-z0-9_-]{1,29})$/.exec(message.text)?.[1];
    if (source)
      return { updateId, telegramId, action: "entry", source, ...entryTime };
    // The menu opens a known chat, where Telegram does not show the start notice.
    const command = botCommands.find((c) => "/" + c.command === message.text);
    if (command && "source" in command)
      return {
        updateId,
        telegramId,
        action: "entry",
        source: command.source,
      };
    const token = /^\/start ([\w-]{32})$/.exec(message.text)?.[1];
    if (token) return { updateId, telegramId, action: "start", token };
  }
  if (callback && callback.from.id === callback.message.chat.id) {
    const choice = /^f:([a-f0-9-]{36}):([0-4])$/.exec(callback.data);
    if (choice)
      return (
        funnelEvent.safeParse({
          updateId,
          telegramId: String(callback.from.id),
          action: "choose",
          deliveryId: choice[1],
          choice: Number(choice[2]),
        }).data ?? null
      );
    const place = /^w:(show|join|leave):(\d{0,4}):([a-z0-9_-]{0,29})$/.exec(
      callback.data,
    );
    if (place)
      return (
        funnelEvent.safeParse({
          updateId,
          telegramId: String(callback.from.id),
          action: "waitlist",
          step: place[1],
          ...(place[2] ? { edition: Number(place[2]) } : {}),
          ...(place[3] ? { source: place[3] } : {}),
        }).data ?? null
      );
    const [action, attemptId, ...extra] = callback.data.split(":");
    if (!extra.length) {
      const name =
        action === "approve" ? readSender(callback.from)?.name : null;
      const loginName = name?.username ? "@" + name.username : name?.firstName;
      return (
        telegramEvent.safeParse({
          updateId,
          telegramId: String(callback.from.id),
          action,
          attemptId,
          ...(loginName ? { loginName } : {}),
        }).data ?? null
      );
    }
  }
  return null;
}

// Public handoff only. Never forward the original token, link or callback.
function privateTrigger(raw: unknown) {
  const parsed = update.safeParse(raw);
  if (!parsed.success) return null;
  const { message, callback_query: button } = parsed.data;
  if (message && !button && message.from.id === message.chat.id)
    return { chat: String(message.from.id), text: message.text };
  if (button && !message && button.from.id === button.message.chat.id)
    return { chat: String(button.from.id), text: null };
  return null;
}
export function oldBotRedirect(raw: unknown, username: string) {
  const incoming = privateTrigger(raw);
  if (
    !incoming ||
    (incoming.text !== null &&
      !/^\/[A-Za-z0-9_]+(?:@\w+)?(?:\s|$)/.test(incoming.text))
  )
    return null;
  return {
    chat_id: incoming.chat,
    text: "Мы переехали. Открой нового бота и нажми «Старт».",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Перейти в новый бот", url: transferEntry(username) }],
      ],
    },
  };
}
/** The link of a letter, `t.me/<bot>?start=community`. */
export function communityChat(raw: unknown) {
  const incoming = privateTrigger(raw);
  return incoming?.text === "/start " + communityStart ? incoming.chat : null;
}
export function transferChat(raw: unknown) {
  const incoming = privateTrigger(raw);
  return incoming?.text === "/start " + transferStart ? incoming.chat : null;
}
