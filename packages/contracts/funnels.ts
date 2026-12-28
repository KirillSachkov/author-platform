import { formatTelegram, telegramLink } from "./telegram-format.js";
import {
  sourceTag,
  channelId,
  messageCommands,
  messageList,
  messageEdition,
  messageAsset,
  messageDraft,
  messageApproval,
  messageExtras,
  messageText as text,
  recipients,
  revision,
  saveRevision,
  validMessage,
} from "./communications.js";
export { formatTelegram };
export { telegramLink };
export { type TelegramStyle } from "./telegram-format.js";
import { z } from "zod";
import { telegramMessageDate } from "./telegram.js";
import { buttonLabel } from "./communications.js";

export const funnelPath = "/api/v1/funnels";
export const funnelMediaPath = funnelPath + "/media/";
export function funnelMediaId(path: string | undefined) {
  if (!path?.startsWith(funnelMediaPath)) return;
  return z.uuid().safeParse(path.slice(funnelMediaPath.length)).data;
}
export const funnelBotPath = "/api/v1/internal/funnels/";
export { sourceTag };
const stepId = z.string().regex(/^[a-z0-9_-]{1,32}$/);
export const contactId = z.string().regex(/^[1-9]\d{0,15}$/);
const title = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/);
const choice = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\r\n]+$/),
  next: stepId,
});
const destinations = { yes: stepId, no: stepId };
/** Telegram opens this address inside the chat. It carries no personal key. */
const miniApp = z.strictObject({
  label: buttonLabel,
  url: z.string().max(2048).refine(telegramLink),
});
export const funnelBranch = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("entered"),
    target: sourceTag,
    ...destinations,
  }),
  z.strictObject({
    kind: z.literal("access"),
    target: z.union([z.uuid(), z.literal("club")]),
    ...destinations,
  }),
  z.strictObject({
    kind: z.enum(["lessonOpened", "offerOpened", "purchased"]),
    target: z.uuid(),
    ...destinations,
  }),
  /** Has a place in the waitlist of the club. */
  z.strictObject({
    kind: z.literal("waiting"),
    target: z.literal("club"),
    ...destinations,
  }),
]);
export type FunnelBranch = z.infer<typeof funnelBranch>;
const step = z
  .strictObject({
    ...messageExtras,
    branch: funnelBranch.optional(),
    id: stepId,
    text,
    delaySeconds: z
      .number()
      .int()
      .min(0)
      .max(30 * 86400),
    next: stepId.optional(),
    offerId: z.uuid().optional(),
    choices: z.array(choice).min(2).max(5).optional(),
    /** A button that shows the invitation to the waitlist and what a place means. */
    waitlist: z.strictObject({ label: buttonLabel }).optional(),
  })
  .refine(validMessage);
export const funnelDraft = z
  .strictObject({
    singleMessage: z.literal(true).optional(),
    title,
    material: z.union([
      z
        .strictObject({
          publicationId: z.uuid(),
          following: z.array(z.uuid()).min(1).max(9).optional(),
          days: z.int().min(1).max(3650).optional(),
          renewable: z.boolean().optional(),
        })
        .refine(
          ({ publicationId, following = [] }) =>
            new Set([publicationId, ...following].map((id) => id.toLowerCase()))
              .size ===
            1 + following.length,
        ),
      z.strictObject({
        title,
        content: z.string().trim().min(1).max(20000),
      }),
      z.strictObject({ app: miniApp }),
    ]),
    first: stepId,
    steps: z.array(step).min(1).max(30),
  })
  .refine(({ singleMessage, material, first, steps }) => {
    const app = "app" in material;
    if (!singleMessage) return !app;
    const [card] = steps;
    return (
      (app || ("publicationId" in material && !material.following)) &&
      steps.length === 1 &&
      card?.id === first &&
      card.delaySeconds === 0 &&
      card.text.length <= 900 &&
      !card.buttons &&
      !card.branch &&
      !card.choices &&
      !card.next &&
      !card.offerId &&
      !card.waitlist &&
      (app
        ? !card.media ||
          (card.media.length === 1 && card.media[0]?.kind === "photo")
        : card.media?.length === 1 && card.media[0]?.kind === "video")
    );
  });
export type FunnelDraft = z.infer<typeof funnelDraft>;
const supported = [
  z.strictObject({
    action: z.literal("list"),
    statistics: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal("save"),
    slug: sourceTag,
    expectedRevision: saveRevision,
    draft: funnelDraft,
  }),
  z.strictObject({
    action: z.literal("preview"),
    slug: sourceTag,
    revision: revision.optional(),
  }),
  z.strictObject({ action: z.literal("history"), slug: sourceTag }),
  ...messageCommands,
  z.strictObject({
    action: z.literal("publish"),
    slug: sourceTag,
    expectedRevision: revision,
  }),
  z.strictObject({
    action: z.literal("entry"),
    source: sourceTag,
    versionId: z.uuid(),
    previousVersionId: z.uuid().optional(),
  }),
  z.strictObject({ action: z.literal("stop"), versionId: z.uuid() }),
  z.strictObject({
    action: z.literal("test"),
    slug: sourceTag,
    expectedRevision: revision,
    operationId: z.uuid(),
  }),
  z.strictObject({ action: z.literal("status"), operationId: z.uuid() }),
] as const;
export const authorFunnelCommand = z.discriminatedUnion("action", supported);
// Accept the former shape only on the versioned HTTP route so a legacy caller
// receives the explicit refusal to send without confirmation.
export const funnelCommand = z.discriminatedUnion("action", [
  ...supported,
  z.strictObject({
    action: z.literal("broadcast"),
    operationId: z.uuid(),
    recipients,
    offerId: z.uuid().optional(),
    text,
  }),
]);
export type FunnelCommand = z.infer<typeof funnelCommand>;

const update = {
  updateId: z.number().int().nonnegative(),
  telegramId: contactId,
};
/** The author's channel. The bot puts this button under every material. */
export const channelButton = {
  label: "Канал Кирилла",
  url: "https://t.me/sachkov_blog",
} as const;
/** Shown in the profile of the bot and next to a shared link to it. */
export const botAbout =
  "Материалы к роликам Кирилла Сачкова. Канал: @sachkov_blog";
/** Shown above the start button. A changed meaning needs a new edition. */
export const startNotice = {
  edition: 2,
  text: `Здесь я выдаю материалы к своим роликам и пишу о новых. Мой канал – @sachkov_blog.

Нажимая «Старт», ты соглашаешься получать мои сообщения, включая новости и предложения, и принимаешь политику данных: sachkov.dev/legal/privacy. Отписаться – /stop.`,
} as const;
/** The menu of the bot. A command with a source works as the link of that entry. */
export const botCommands = [
  {
    command: "models",
    description: "Тир-лист ИИ-моделей и подписок",
    source: "models",
  },
  { command: "waitlist", description: "Лист ожидания клуба" },
  { command: "stop", description: "Отписаться от рассылки" },
] as const;
export const funnelEvent = z.discriminatedUnion("action", [
  z.strictObject({
    ...update,
    action: z.literal("entry"),
    source: sourceTag,
    messageDate: telegramMessageDate.optional(),
    notice: z.literal(startNotice.edition).optional(),
  }),
  z.strictObject({ ...update, action: z.literal("workshop") }),
  z.strictObject({
    ...update,
    action: z.literal("waitlist"),
    /** `open` came as a message, the others from a button. */
    step: z.enum(["open", "show", "join", "leave"]),
    source: sourceTag.optional(),
    /** The edition of the notice above the button of joining. */
    edition: z.int().positive().optional(),
    messageDate: telegramMessageDate.optional(),
    notice: z.literal(startNotice.edition).optional(),
  }),
  z.strictObject({ ...update, action: z.literal("subscribe") }),
  z.strictObject({ ...update, action: z.literal("unsubscribe") }),
  z.strictObject({
    ...update,
    action: z.literal("choose"),
    deliveryId: z.uuid(),
    choice: z.number().int().min(0).max(4),
  }),
]);
export type FunnelEvent = z.infer<typeof funnelEvent>;

/** A button of the waitlist. The bot returns the step, the edition and the source. */
export const waitlistButton = z.strictObject({
  step: z.enum(["show", "join", "leave"]),
  label: buttonLabel,
  edition: z.int().positive().max(9999).optional(),
  source: sourceTag.optional(),
});
export type WaitlistButton = z.infer<typeof waitlistButton>;

export const funnelDelivery = z
  .strictObject({
    ...messageExtras,
    materialUrl: z.url({ protocol: /^https?$/ }).optional(),
    app: miniApp.optional(),
    previewOffer: z.uuid().optional(),
    student: contactId.optional(),
    id: z.uuid(),
    chat: z.union([contactId, channelId]),
    channel: z.enum(["preview", "publish"]).optional(),
    text: z.string(),
    document: z.string().optional(),
    offer: z.strictObject({ id: z.uuid(), source: sourceTag }).optional(),
    choices: z.array(z.string()).max(5).optional(),
    waitlist: waitlistButton.optional(),
  })
  .refine(
    (job) =>
      validMessage(job) &&
      (!job.materialUrl ||
        (job.media?.length === 1 &&
          job.media[0]?.kind === "video" &&
          !job.offer &&
          !job.buttons &&
          !job.choices &&
          !job.channel &&
          !job.student &&
          !job.waitlist &&
          !job.previewOffer)) &&
      // Telegram accepts this button in private chats only.
      (!job.app ||
        (!job.materialUrl &&
          !job.channel &&
          job.document === undefined &&
          (job.media?.length ?? 0) < 2)) &&
      !!job.channel === job.chat.startsWith("-") &&
      (!job.previewOffer || (!job.offer && job.document === undefined)),
  );
export type FunnelDelivery = z.infer<typeof funnelDelivery>;
export const funnelAck = z.strictObject({
  id: z.uuid(),
  outcome: z.enum(["delivered", "rejected", "unknown"]),
});
export const funnelOutcome = funnelAck.shape.outcome;
export type FunnelOutcome = z.infer<typeof funnelOutcome>;
export const funnelRelayStarted = "X-Telegram-Dispatch";
export const funnelDispatchRequest = z.strictObject({
  id: z.uuid(),
  controlledOutcome: funnelOutcome.optional(),
});
export const funnelDispatchResult = z.enum([
  "send",
  "stale",
  "suppressed",
  ...funnelOutcome.options,
]);
export const funnelRelayRequest = z.strictObject({
  delivery: funnelDelivery,
  startBefore: z.int(),
});
export const funnelReply = z.strictObject({
  status: z.number().int().min(200).max(599),
  view: z.record(z.string(), z.unknown()),
});

function responseShape(
  command: FunnelCommand,
): z.ZodType<Record<string, unknown>> {
  switch (command.action) {
    case "list":
      return command.statistics ? funnelStatistics : funnelCatalog;
    case "preview":
      return command.revision === undefined
        ? funnelPreview
        : funnelPreview.extend({ revision: z.literal(command.revision) });
    case "save":
      return funnelSaved.extend({
        revision: z.literal(command.expectedRevision + 1),
      });
    case "history":
      return z.strictObject({
        revisions: z.array(z.strictObject({ revision, title: z.string() })),
      });
    case "publish":
      return z.strictObject({ versionId: z.uuid() });
    case "entry":
      return z.strictObject({
        source: z.literal(command.source),
        start: z.literal("f_" + command.source),
        botUrl: z.string().refine((value) => {
          const link = URL.parse(value);
          return (
            !!link &&
            ((link.origin === "https://t.me" &&
              /^\/[a-zA-Z0-9_]{1,32}$/.test(link.pathname)) ||
              (link.origin === "https://telegram.invalid" &&
                link.pathname === "/author_platform_bot")) &&
            value === link.origin + link.pathname + "?start=f_" + command.source
          );
        }),
      });
    case "stop":
      return z.strictObject({
        versionId: z.literal(command.versionId),
        stopped: z.literal(true),
      });
    case "uploadMedia":
      return z.strictObject({
        asset: messageAsset.refine(
          (a) =>
            a.name === command.name.trim() &&
            a.kind === command.kind &&
            a.bytes === atob(command.data).length,
        ),
      });
    case "messages":
      return z.strictObject({ messages: messageList });
    case "message":
      return messageEdition.extend({
        id: z.literal(command.id.toLowerCase()),
        revision:
          command.revision === undefined
            ? revision
            : z.literal(command.revision),
      });
    case "review":
      return z.strictObject({
        draft: messageDraft,
        approval: messageApproval.extend({
          id: z.literal(command.id.toLowerCase()),
          revision: z.literal(command.expectedRevision),
        }),
      });
    case "test":
    case "trial":
    case "confirm":
      return z.strictObject({ operationId: z.literal(command.operationId) });
    case "cancelMessage":
      return z.strictObject({ cancelled: z.literal(true) });
    case "compose":
      return z.strictObject({
        id: z.literal(command.id),
        revision: z.literal(command.expectedRevision + 1),
      });
    case "status":
      return z.strictObject({
        operationId: z.literal(command.operationId),
        action: z.enum(["test", "broadcast"]),
        deliveries: z.partialRecord(
          z.enum([
            "pending",
            "sending",
            "delivered",
            "rejected",
            "suppressed",
            "unknown",
          ]),
          z.int().nonnegative(),
        ),
      });
    case "broadcast":
      return z.never();
  }
}
export function parseFunnelReply(command: FunnelCommand, value: unknown) {
  const reply = funnelReply.parse(value);
  if (reply.status !== 200) return reply;
  const result = responseShape(command).safeParse(reply.view);
  if (result.success) return { status: reply.status, view: result.data };
  throw new Error(
    "Не удалось подтвердить результат. Проверь статус операции перед повтором.",
  );
}

export const funnelCatalog = z.strictObject({
  publications: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        open: z.boolean(),
        videoBlocks: z.array(z.uuid()),
      }),
    )
    .default([]),
  drafts: z.array(
    z.strictObject({
      slug: sourceTag,
      title: z.string(),
      revision: z.number().int(),
    }),
  ),
  versions: z.array(
    z.strictObject({
      versionId: z.uuid(),
      slug: sourceTag,
      revision: z.number().int(),
      stopped: z.boolean(),
    }),
  ),
  sources: z.array(
    z.strictObject({
      source: sourceTag,
      versionId: z.uuid(),
      title: z.string().optional(),
      entries: z.int().optional(),
      received: z.int().optional(),
      lastEntry: z.iso.datetime().nullable().optional(),
      starts: z.int().optional(),
      fresh: z.int().optional(),
      returning: z.int().optional(),
      opened: z.int().optional(),
      delivered: z.int().optional(),
      subscriptions: z.int().optional(),
      stops: z.int().optional(),
    }),
  ),
});
export const funnelStatistics = funnelCatalog.extend({
  sources: z.array(funnelCatalog.shape.sources.element.required()),
  materials: z.array(
    z.strictObject({
      id: z.uuid(),
      people: z.int(),
      engaged: z.int(),
      links: z.int(),
      opened: z.int(),
    }),
  ),
  broadcasts: z.array(
    z.strictObject({
      title: z.string(),
      preview: z.string(),
      channel: z.boolean(),
      at: z.iso.datetime(),
      total: z.int(),
      delivered: z.int(),
      pending: z.int(),
      suppressed: z.int(),
      rejected: z.int(),
      unknown: z.int(),
    }),
  ),
});
export const funnelSaved = z.strictObject({
  revision: z.number().int(),
  valid: z.boolean(),
  reason: z
    .enum(["protected_video", "publication_required", "invalid_graph"])
    .optional(),
});
export const funnelPreview = funnelSaved.extend({
  draft: funnelDraft,
  deliveryPreview: z.array(z.string()).optional(),
});
