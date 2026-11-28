import { z } from "zod";
import {
  telegramEvent,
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
      forward_origin: z.unknown().optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: person,
      message: z.object({ chat }),
      data: z.string(),
    })
    .optional(),
});
export function readUpdate(raw: unknown): TelegramEvent | null {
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
    if (message.text === "/start")
      return { updateId, telegramId, action: "material" };
    const token = /^\/start ([\w-]{32})$/.exec(message.text)?.[1];
    if (token) return { updateId, telegramId, action: "start", token };
  }
  if (callback && callback.from.id === callback.message.chat.id) {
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
