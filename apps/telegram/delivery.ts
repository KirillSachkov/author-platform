import { sampleFile } from "../../packages/contracts/telegram.js";
import {
  formatTelegram,
  funnelBotPath,
  funnelDelivery,
  funnelDispatchResult,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../packages/contracts/funnels.js";
import {
  confirmationCode,
  botReply,
  type BotReply,
} from "../../packages/contracts/telegram.js";
import { readUpdate, transferChat } from "./update.js";

async function internal(path: string, body: unknown, timeout = 10000) {
  const response = await fetch(new URL(path, process.env.API_URL), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Contact-Change": "1",
      "X-Telegram-Formatting": "1",
      Authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error("Telegram application API unavailable");
  return response;
}
export async function processUpdate(raw: unknown) {
  const chat = transferChat(raw);
  if (chat)
    return {
      chat,
      reply: {
        kind: "message" as const,
        text: "Открой сайт и выбери «Войти через Telegram». Сверь номер запроса и подтверди вход здесь. Если раньше входил только по почте, воспользуйся кодом на тот же адрес.",
      },
      // No queued delivery, account creation or subscription at this stage.
      acknowledge: () => Promise.resolve(),
    };
  const event = readUpdate(raw);
  if (!event) return null;
  if (
    event.action === "workshop" ||
    event.action === "entry" ||
    event.action === "unsubscribe" ||
    event.action === "choose"
  ) {
    await internal(funnelBotPath + "event", event);
    return { queued: true as const };
  }
  const identityPath = "/api/v1/auth/internal/telegram";
  const response = await internal(identityPath, event);
  const reply = botReply.nullable().parse(await response.json());
  return reply
    ? {
        chat: event.telegramId,
        reply,
        acknowledge: (outcome: "rejected" | "delivered") =>
          internal(identityPath + "/ack", {
            updateId: event.updateId,
            outcome,
          }),
      }
    : null;
}
export function cabinetAddress(value: string | undefined) {
  if (!value) throw new Error("Missing cabinet address");
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Invalid cabinet address");
  return url;
}

export function delivery(chat: string, reply: BotReply) {
  const cabinet = process.env.TELEGRAM_ACCOUNT_URL;
  if (reply.kind === "material") {
    const form = new FormData();
    form.set("chat_id", chat);
    form.set(
      "document",
      new Blob([sampleFile.content], { type: "text/plain" }),
      "lesson.txt",
    );
    form.set(
      "caption",
      "Пробный урок. Открой сайт и выбери «Войти через Telegram». Сверь номер запроса и подтверди вход здесь." +
        (cabinet ? " Кабинет: " + cabinet : ""),
    );
    return { method: "sendDocument", body: form };
  }
  const payload =
    reply.kind === "prompt"
      ? {
          chat_id: chat,
          text:
            {
              login: "Подтвердить вход в кабинет?",
              link: "Привязать этот Telegram к кабинету?",
              "change-current": "Подтвердить смену почты кабинета?",
              "change-next":
                "Подтвердить замену Telegram в кабинете этим аккаунтом?",
            }[reply.purpose] +
            (cabinet ? " Сайт " + cabinetAddress(cabinet).host + "." : "") +
            " Сверь номер запроса с исходной вкладкой – " +
            confirmationCode(reply.attemptId) +
            ". Твой Telegram ID – " +
            chat +
            ". Если запрос создал другой человек, отмени его.",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "Подтвердить",
                  callback_data: "approve:" + reply.attemptId,
                },
                { text: "Отменить", callback_data: "deny:" + reply.attemptId },
              ],
            ],
          },
        }
      : {
          chat_id: chat,
          text: reply.text + (cabinet ? " Кабинет: " + cabinet : ""),
        };
  return { method: "sendMessage", body: JSON.stringify(payload) };
}

export async function claimFunnel(legacy = false) {
  const response = await internal(
    funnelBotPath + (legacy ? "claim" : "reserve"),
    {},
  );
  return funnelDelivery.nullable().parse(await response.json());
}

export async function dispatchFunnel(
  id: string,
  controlledOutcome?: FunnelOutcome,
) {
  const response = await internal(
    funnelBotPath + "dispatch",
    { id, controlledOutcome },
    45000,
  );
  return funnelDispatchResult.parse(await response.json());
}

export function acknowledgeFunnel(
  id: string,
  outcome: "delivered" | "rejected" | "unknown",
) {
  return internal(funnelBotPath + "ack", { id, outcome });
}

export function funnelOfferUrl(
  offer: FunnelDelivery["offer"],
  previewOffer?: string,
) {
  const origin = process.env.TELEGRAM_ACCOUNT_URL;
  const id = offer?.id ?? previewOffer;
  if (!id || !origin) return undefined;
  const url = new URL("/offers/" + id.toLowerCase(), origin);
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (offer) url.searchParams.set("source", offer.source);
  return url.href;
}

export function funnelMessage(job: FunnelDelivery) {
  if (job.document !== undefined) {
    const form = new FormData();
    form.set("chat_id", job.chat);
    form.set(
      "document",
      new Blob([job.document], { type: "text/plain" }),
      "material.txt",
    );
    form.set("caption", job.text);
    return { method: "sendDocument", body: form };
  }
  const message = job.format ? formatTelegram(job.text) : { text: job.text };
  if (!message) throw new Error("Invalid Telegram formatting");
  const offer = funnelOfferUrl(job.offer, job.previewOffer);
  const keyboard: (
    { text: string; callback_data: string } | { text: string; url: string }
  )[][] =
    job.choices?.map((text, index) => [
      { text, callback_data: "f:" + job.id + ":" + index },
    ]) ?? [];
  if (job.student)
    keyboard.push([
      { text: "Telegram ученика", url: "tg://user?id=" + job.student },
    ]);
  if (offer) keyboard.unshift([{ text: "Открыть предложение", url: offer }]);
  return {
    method: "sendMessage",
    body: JSON.stringify({
      chat_id: job.chat,
      ...message,
      ...(keyboard.length
        ? { reply_markup: { inline_keyboard: keyboard } }
        : {}),
    }),
  };
}
