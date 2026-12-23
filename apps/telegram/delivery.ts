import { createHash } from "node:crypto";
import { sampleFile } from "../../packages/contracts/telegram.js";
import {
  formatTelegram,
  funnelBotPath,
  funnelDelivery,
  funnelDispatchResult,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../packages/contracts/funnels.js";
import { botReply, type BotReply } from "../../packages/contracts/telegram.js";
import { clubChat, readUpdate, transferChat } from "./update.js";

async function internal(
  path: string,
  body: unknown,
  timeout = 10000,
  materialCards = false,
) {
  const response = await fetch(new URL(path, process.env.API_URL), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Contact-Change": "1",
      "X-Telegram-Formatting": "1",
      "X-Telegram-Messages": "1",
      ...(materialCards ? { "X-Telegram-Material-Cards": "1" } : {}),
      Authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error("Telegram application API unavailable");
  return response;
}
// A forwarded entry URL carries no entitlement. Only the private sender
// and a live server-side check can change the greeting.
async function isMember(chat: string) {
  try {
    const response = await internal(
      "/api/v1/auth/internal/telegram/access",
      chat,
      3000,
    );
    const status: unknown = await response.json();
    return (
      !!status &&
      typeof status === "object" &&
      "active" in status &&
      status.active === true
    );
  } catch {
    // The website remains available even if this optional check fails.
    return false;
  }
}
const opened = {
  kind: "message",
  platform: true,
  text: "Доступ к платформе открыт.",
} as const;
async function greeting(chat: string) {
  return (await isMember(chat))
    ? opened
    : { ...opened, text: "Войди на платформу через Telegram." };
}
// The website decides whether sales are open; the bot only shows the way.
async function invitation(chat: string) {
  return (await isMember(chat))
    ? opened
    : ({
        kind: "message",
        platform: true,
        club: true,
        text: "Закрытый клуб – курсы, материалы, эфиры и сообщество. Тарифы и оплата на сайте. После оплаты пришлю сюда приглашение в сообщество.",
      } as const);
}

export async function processUpdate(raw: unknown) {
  const chat = transferChat(raw);
  if (chat)
    return {
      chat,
      reply: await greeting(chat),
      // No queued delivery, account creation or subscription at this stage.
      acknowledge: () => Promise.resolve(),
    };
  const visitor = clubChat(raw);
  if (visitor)
    return {
      chat: visitor,
      reply: await invitation(visitor),
      acknowledge: () => Promise.resolve(),
    };
  const event = readUpdate(raw);
  if (!event) return null;
  if (
    event.action === "workshop" ||
    event.action === "entry" ||
    event.action === "subscribe" ||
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
        reply:
          event.action === "material" && reply.kind === "message"
            ? { ...reply, platform: true as const }
            : reply,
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

export function delivery(
  chat: string,
  reply: BotReply | Awaited<ReturnType<typeof greeting | typeof invitation>>,
) {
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
      "Пробный урок. Открой сайт и выбери «Войти через Telegram». Подтверди вход здесь." +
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
            " Если это не ты, нажми «Отменить».",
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
          text:
            reply.text +
            (!("platform" in reply) && cabinet ? " Кабинет: " + cabinet : ""),
          ...("platform" in reply && cabinet
            ? {
                reply_markup: {
                  inline_keyboard: [
                    [
                      "club" in reply
                        ? {
                            text: "Вступить в клуб",
                            url: new URL(
                              "/join?source=bot",
                              cabinetAddress(cabinet),
                            ).href,
                          }
                        : {
                            text: "Открыть платформу",
                            url: cabinetAddress(cabinet).href,
                          },
                    ],
                  ],
                },
              }
            : {}),
        };
  return { method: "sendMessage", body: JSON.stringify(payload) };
}

export async function claimFunnel(legacy = false, materialCards = true) {
  const response = await internal(
    funnelBotPath + (legacy ? "claim" : "reserve"),
    {},
    undefined,
    !legacy && materialCards,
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

// Fetch from the application API only, and only while this bot owns the
// reservation. Never pass an author-provided URL or file identifier to Telegram.
export async function mediaFor(job: FunnelDelivery) {
  const media = new Map<string, Blob>();
  for (const asset of job.media ?? []) {
    const response = await internal(
      funnelBotPath + "media",
      { id: asset.id, delivery: job.id },
      15000,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (
      bytes.length !== asset.bytes ||
      createHash("sha256").update(bytes).digest("hex") !== asset.sha256
    )
      throw new Error("Telegram media mismatch");
    media.set(asset.id, new Blob([bytes], { type: asset.mime }));
  }
  return media;
}

export function funnelMessage(
  job: FunnelDelivery,
  assets?: ReadonlyMap<string, Blob>,
) {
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
  for (const button of job.buttons ?? [])
    keyboard.push([{ text: button.label, url: button.url }]);
  if (job.materialUrl)
    keyboard.push([{ text: "Открыть материал", url: job.materialUrl }]);
  if (job.student)
    keyboard.push([
      { text: "Telegram ученика", url: "tg://user?id=" + job.student },
    ]);
  if (offer) keyboard.unshift([{ text: "Открыть предложение", url: offer }]);
  if (job.media?.length) {
    const form = new FormData();
    form.set("chat_id", job.chat);
    const caption = {
      caption: message.text,
      ...("entities" in message ? { caption_entities: message.entities } : {}),
    };
    const album = job.media.length > 1;
    if (album && keyboard.length) throw new Error("Unexpected album keyboard");
    const parts = job.media.map((asset, index) => {
      const file = assets?.get(asset.id);
      if (!file) throw new Error("Missing Telegram media");
      const name = job.materialUrl
        ? "animation"
        : album
          ? "file" + index
          : asset.kind;
      form.set(name, file, asset.name);
      return {
        type: asset.kind,
        media: "attach://" + name,
        ...(index === 0 ? caption : {}),
      };
    });
    if (album) {
      form.set("media", JSON.stringify(parts));
      return { method: "sendMediaGroup", body: form };
    }
    form.set("caption", caption.caption);
    if (caption.caption_entities)
      form.set("caption_entities", JSON.stringify(caption.caption_entities));
    if (keyboard.length)
      form.set("reply_markup", JSON.stringify({ inline_keyboard: keyboard }));
    return {
      method: job.materialUrl
        ? "sendAnimation"
        : {
            photo: "sendPhoto",
            video: "sendVideo",
            document: "sendDocument",
          }[job.media[0]!.kind],
      body: form,
    };
  }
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
