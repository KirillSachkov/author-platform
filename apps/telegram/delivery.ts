import { createHash } from "node:crypto";
import { sampleFile } from "../../packages/contracts/telegram.js";
import {
  formatTelegram,
  funnelBotPath,
  funnelDelivery,
  funnelDispatchResult,
  startNotice,
  channelButton,
  type FunnelDelivery,
  type FunnelOutcome,
} from "../../packages/contracts/funnels.js";
import {
  communityInvitation,
  communityInvitationPath,
} from "../../packages/contracts/community.js";
import { botReply, type BotReply } from "../../packages/contracts/telegram.js";
import {
  rosterPlace,
  rosterWelcome,
  type RosterPlace,
} from "../../packages/contracts/transfer-roster.js";
import { communityChat, readUpdate, transferChat } from "./update.js";

class RefusedRequest extends Error {
  constructor() {
    super("Telegram application API refused the request");
  }
}
export async function internal(
  path: string,
  body: unknown,
  timeout = 10000,
  current = false,
) {
  const response = await fetch(new URL(path, process.env.API_URL), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Contact-Change": "1",
      "X-Telegram-Formatting": "1",
      "X-Telegram-Messages": "1",
      "X-Telegram-Sign-In-Device": "1",
      ...(current
        ? {
            "X-Telegram-Material-Cards": "1",
            "X-Telegram-Apps": "1",
            "X-Telegram-Waitlist": "1",
          }
        : {}),
      Authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 400) throw new RefusedRequest();
  if (!response.ok) throw new Error("Telegram application API unavailable");
  return response;
}
// A forwarded entry URL carries no entitlement. Only the private sender
// and a live server-side check can change the greeting.
async function greeting(chat: string) {
  let active = false;
  let place: RosterPlace = null;
  try {
    const response = await internal(
      "/api/v1/auth/internal/telegram/access",
      chat,
      3000,
    );
    const status: unknown = await response.json();
    active =
      !!status &&
      typeof status === "object" &&
      "active" in status &&
      status.active === true;
    place =
      status && typeof status === "object" && "place" in status
        ? (rosterPlace.safeParse(status.place).data ?? null)
        : null;
  } catch {
    // The website remains available even if this optional check fails.
  }
  return {
    kind: "message" as const,
    platform: true as const,
    place,
    text: place
      ? rosterWelcome
      : active
        ? "Доступ к платформе открыт."
        : "Войди на платформу через Telegram.",
  };
}

async function invitation(chat: string) {
  try {
    const response = await internal(
      communityInvitationPath,
      { person: chat },
      // Everyone else waits for this answer.
      8000,
    );
    return {
      kind: "message" as const,
      ...communityInvitation.parse(await response.json()),
    };
  } catch {
    return {
      kind: "message" as const,
      text: "Сейчас не получилось проверить доступ. Открой ссылку из письма ещё раз через минуту.",
      buttons: [],
    };
  }
}

/** `noticeSince` is the second the start notice appeared, when it is shown. */
export async function processUpdate(raw: unknown, noticeSince?: number) {
  const chat = transferChat(raw);
  if (chat)
    return {
      chat,
      reply: await greeting(chat),
      // Nothing is queued. The answer repeats on the next command.
      acknowledge: () => Promise.resolve(),
    };
  const visitor = communityChat(raw);
  if (visitor)
    return {
      chat: visitor,
      reply: await invitation(visitor),
      acknowledge: () => Promise.resolve(),
    };
  const event = readUpdate(raw);
  if (!event) return null;
  if (
    event.action === "waitlist" ||
    event.action === "entry" ||
    event.action === "subscribe" ||
    event.action === "unsubscribe" ||
    event.action === "choose"
  ) {
    const noticed =
      (event.action === "entry" || event.action === "waitlist") &&
      noticeSince !== undefined &&
      (event.messageDate ?? 0) > noticeSince;
    try {
      await internal(
        funnelBotPath + "event",
        noticed ? { ...event, notice: startNotice.edition } : event,
      );
    } catch (error) {
      // The previous release of the API has no waitlist in the chat.
      if (event.action !== "waitlist" || !(error instanceof RefusedRequest))
        throw error;
      return {
        chat: event.telegramId,
        reply: {
          kind: "message" as const,
          text: "Лист ожидания сейчас недоступен. Попробуй позже.",
        },
        acknowledge: () => Promise.resolve(),
      };
    }
    // A member may return through any link of the bot. Tell them once.
    if (
      event.action === "entry" ||
      (event.action === "waitlist" && event.step === "open")
    ) {
      const reply = await greeting(event.telegramId);
      if (reply.place === "granted")
        return {
          chat: event.telegramId,
          reply,
          acknowledge: () => Promise.resolve(),
        };
    }
    return { queued: true as const };
  }
  const identityPath = "/api/v1/auth/internal/telegram";
  let response: Response;
  try {
    response = await internal(identityPath, event);
  } catch (error) {
    // The previous release of the API does not know this button. Do not repeat it forever.
    if (event.action !== "revoke" || !(error instanceof RefusedRequest))
      throw error;
    return {
      chat: event.telegramId,
      reply: {
        kind: "message" as const,
        text: "Сейчас не получилось. Открой кабинет на сайте и смени способ входа.",
      },
      acknowledge: () => Promise.resolve(),
    };
  }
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
  if ("buttons" in reply)
    return {
      method: "sendMessage",
      body: JSON.stringify({
        chat_id: chat,
        text: reply.text,
        ...(reply.buttons.length
          ? {
              reply_markup: {
                inline_keyboard: reply.buttons.map(({ label, url }) => [
                  { text: label, url },
                ]),
              },
            }
          : {}),
      }),
    };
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
            (reply.device ? " Запрос из браузера: " + reply.device + "." : "") +
            (reply.purpose === "login"
              ? " Этот браузер получит доступ к твоему кабинету."
              : "") +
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
            (!("platform" in reply) && cabinet ? " Кабинет: " + cabinet : "") +
            ("revoke" in reply && reply.revoke
              ? (reply.device ? " Браузер: " + reply.device + "." : "") +
                " Если запрос начал не ты, нажми «Это не я»."
              : ""),
          ...("revoke" in reply && reply.revoke
            ? {
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: "Это не я",
                        callback_data: "revoke:" + reply.revoke,
                      },
                    ],
                  ],
                },
              }
            : {}),
          ...("platform" in reply && cabinet
            ? {
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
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

export async function claimFunnel(legacy = false, current = true) {
  const response = await internal(
    funnelBotPath + (legacy ? "claim" : "reserve"),
    {},
    undefined,
    !legacy && current,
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

const channel = [{ text: channelButton.label, url: channelButton.url }];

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
    if (!job.student)
      form.set("reply_markup", JSON.stringify({ inline_keyboard: [channel] }));
    return { method: "sendDocument", body: form };
  }
  const message = job.format ? formatTelegram(job.text) : { text: job.text };
  if (!message) throw new Error("Invalid Telegram formatting");
  const offer = funnelOfferUrl(job.offer, job.previewOffer);
  const keyboard: (
    | { text: string; callback_data: string }
    | { text: string; url: string }
    | { text: string; web_app: { url: string } }
  )[][] =
    job.choices?.map((text, index) => [
      { text, callback_data: "f:" + job.id + ":" + index },
    ]) ?? [];
  if (job.waitlist) {
    const { step, label, edition, source } = job.waitlist;
    keyboard.push([
      {
        text: label,
        callback_data: ["w", step, edition ?? "", source ?? ""].join(":"),
      },
    ]);
  }
  for (const button of job.buttons ?? [])
    keyboard.push([{ text: button.label, url: button.url }]);
  if (job.app)
    keyboard.push([{ text: job.app.label, web_app: { url: job.app.url } }]);
  if (job.materialUrl)
    keyboard.push([{ text: "Открыть материал", url: job.materialUrl }]);
  if (job.app || job.materialUrl) keyboard.push(channel);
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
