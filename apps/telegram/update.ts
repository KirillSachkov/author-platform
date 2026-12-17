import {
  funnelEvent,
  type FunnelEvent,
} from "../../packages/contracts/funnels.js";
import { z } from "zod";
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
const update = z.object({
  update_id: z.number().int().nonnegative(),
  message: z
    .object({
      chat,
      from: person,
      text: z.string(),
      date: telegramMessageDate.optional(),
      forward_origin: z.unknown().optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: person,
      message: z.object({ chat, forward_origin: z.unknown().optional() }),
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
  if (
    message &&
    !message.forward_origin &&
    message.chat.id === message.from.id
  ) {
    const telegramId = String(message.from.id);
    const entryTime =
      message.date === undefined ? {} : { messageDate: message.date };
    if (message.text === "/start")
      return { updateId, telegramId, action: "material", ...entryTime };
    if (message.text === "/start workshop")
      return { updateId, telegramId, action: "workshop" };
    if (message.text === "/stop")
      return { updateId, telegramId, action: "unsubscribe" };
    const source = /^\/start f_([a-z0-9_-]{1,29})$/.exec(message.text)?.[1];
    if (source)
      return { updateId, telegramId, action: "entry", source, ...entryTime };
    const token = /^\/start ([\w-]{32})$/.exec(message.text)?.[1];
    if (token) return { updateId, telegramId, action: "start", token };
  }
  if (
    callback &&
    !callback.message.forward_origin &&
    callback.from.id === callback.message.chat.id
  ) {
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
    const [action, attemptId, ...extra] = callback.data.split(":");
    if (!extra.length)
      return (
        telegramEvent.safeParse({
          updateId,
          telegramId: String(callback.from.id),
          action,
          attemptId,
        }).data ?? null
      );
  }
  return null;
}
