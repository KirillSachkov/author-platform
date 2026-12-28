import { z } from "zod";
import { enrollmentMode } from "./club-enrollment.js";
import {
  buttonLabel,
  messageText,
  revision,
  saveRevision,
  sourceTag,
} from "./communications.js";
import { formatTelegram, telegramLink } from "./telegram-format.js";

export const clubWindowsPath = "/api/v1/commerce/club-windows";

/** Shown before a person joins the list. A changed meaning needs a new edition. */
export const waitlistNotice = {
  edition: 1,
  bot: "Бот напишет сюда, когда откроются продажи клуба, напомнит о них и предупредит о закрытии. Записываясь, ты соглашаешься на эти сообщения. Выйти из листа – /waitlist, отключить все сообщения бота – /stop.",
  site: "Бот напишет тебе в Telegram, когда откроются продажи клуба, напомнит о них и предупредит о закрытии. Записываясь, ты соглашаешься на эти сообщения. Для них нужен Telegram, привязанный к кабинету. Выйти из листа можно здесь или в боте.",
} as const;

/** An instant with an offset, or a local time in the time zone of the author. */
const moment = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/,
  )
  .refine((value) => {
    // Date.parse moves the thirtieth of February into March.
    const [day = "", clock = ""] = value.split("T");
    const midnight = Date.parse(day + "T00:00Z");
    return (
      Number.isFinite(midnight) &&
      new Date(midnight).toISOString().startsWith(day) &&
      clock < "24" &&
      Number.isFinite(
        Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + "Z"),
      )
    );
  });
const title = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]+$/u);
const zone = z
  .string()
  .max(64)
  .refine((timeZone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone });
      return true;
    } catch {
      return false;
    }
  });
const messageKey = z.string().regex(/^[a-z0-9_-]{1,32}$/);
export const windowMessage = z
  .strictObject({
    key: messageKey,
    enabled: z.boolean(),
    /** Minutes from the start of early access, from the common opening or from the end. */
    when: z.strictObject({
      from: z.enum(["early", "start", "end"]),
      minutes: z.int().min(-43200).max(43200),
    }),
    text: messageText,
    format: z.literal("rich").optional(),
    /** Without an address the button opens the club, or the offer named here. */
    button: z
      .strictObject({
        label: buttonLabel,
        offer: z.uuid().toLowerCase().optional(),
        url: z.string().max(2048).refine(telegramLink).optional(),
      })
      .refine((b) => !b.offer || !b.url)
      .nullable(),
  })
  .refine((m) => !m.format || formatTelegram(m.text) !== null);
export type WindowMessage = z.infer<typeof windowMessage>;
const windowMessages = z
  .array(windowMessage)
  .max(10)
  .refine((all) => new Set(all.map((m) => m.key)).size === all.length);

const id = z.uuid().toLowerCase();
const action = <T extends string>(name: T) =>
  z.strictObject({ action: z.literal(name) });
/** Every change names the revision it was decided on. A preview answers with the state after
 *  the change and saves nothing. */
const change = <T extends string>(name: T) =>
  action(name).extend({
    revision: saveRevision,
    preview: z.literal(true).optional(),
  });
/** The plan of messages has its own revision: 0 before the first save. */
const plan = <T extends string>(name: T) =>
  action(name).extend({ window: id, expectedRevision: revision });
export const clubWindowsCommand = z.discriminatedUnion("action", [
  action("state"),
  action("statistics").extend({ window: id.optional() }),
  action("link").extend({ source: sourceTag }),
  change("open")
    .extend({
      window: id.optional(),
      title: title.optional(),
      endsAt: moment.optional(),
      after: enrollmentMode.optional(),
    })
    // Sales without an end have no window, so no name and nothing after it.
    .refine((c) => c.window ?? c.endsAt ?? !(c.title ?? c.after)),
  change("close").extend({
    mode: z.enum(["closed", "waitlist"]).default("waitlist"),
  }),
  change("schedule").extend({
    title,
    startsAt: moment,
    endsAt: moment,
    earlyAt: moment.nullable().default(null),
    after: enrollmentMode.default("waitlist"),
  }),
  change("change").extend({
    window: id,
    title: title.optional(),
    startsAt: moment.optional(),
    endsAt: moment.optional(),
    earlyAt: moment.nullable().optional(),
    after: enrollmentMode.optional(),
  }),
  change("cancel").extend({ window: id }),
  change("disableWindows").extend({ mode: enrollmentMode }),
  change("setTimeZone").extend({ timeZone: zone }),
  change("setInvitation").extend({
    text: z.string().trim().min(1).max(1000).nullable(),
  }),
  action("saveMessages").extend({
    window: id,
    expectedRevision: saveRevision,
    messages: windowMessages,
  }),
  plan("testMessages").extend({ operationId: id }),
  plan("reviewMessages"),
  plan("confirmMessages").extend({ token: id, confirmed: z.literal(true) }),
  plan("cancelMessages"),
]);
export type ClubWindowsCommand = z.infer<typeof clubWindowsCommand>;

const count = z.int().nonnegative();
const at = z.iso.datetime();
/** One moment for a program and for a person: UTC and the clock of the author. */
const clock = z.strictObject({ utc: at, local: z.string() });
export type Clock = z.infer<typeof clock>;
const outcomes = z.strictObject({
  delivered: count,
  /** Refused by Telegram. Tried three times in all. */
  rejected: count,
  /** The answer was lost. Never sent again. */
  unknown: count,
  /** The person bought, joined the club or withdrew before the message. */
  suppressed: count,
  /** No Telegram linked to the cabinet yet, or another attempt is due. */
  waiting: count,
});
const messagesView = z.strictObject({
  revision,
  state: z.enum(["draft", "approved"]),
  items: z.array(
    windowMessage.safeExtend({
      at: clock.nullable(),
      outcomes,
    }),
  ),
});
export const windowStatus = z.enum([
  "planned",
  "early",
  "open",
  "ended",
  "cancelled",
]);
export const clubWindow = z.strictObject({
  id,
  title: z.string(),
  mode: enrollmentMode,
  status: windowStatus,
  startsAt: clock,
  endsAt: clock,
  earlyAt: clock.nullable(),
  after: enrollmentMode,
  messages: messagesView.nullable(),
});
export type ClubWindow = z.infer<typeof clubWindow>;
export const clubWindowsState = z.strictObject({
  revision: count,
  timeZone: z.string(),
  now: clock,
  /** What applies outside the windows, and what a person without a place in the list gets now. */
  mode: enrollmentMode,
  effective: enrollmentMode,
  /** The next moment when the mode changes by itself. */
  next: z.strictObject({ at: clock, mode: enrollmentMode }).nullable(),
  payment: z.strictObject({
    authorized: z.boolean(),
    open: z.boolean(),
    explanation: z.string(),
  }),
  invitation: z.string().nullable(),
  list: z.strictObject({
    waiting: count,
    agreed: count,
    withoutConsent: count,
    stopped: count,
  }),
  windows: z.array(clubWindow),
});
export type ClubWindowsState = z.infer<typeof clubWindowsState>;

export const windowStatistics = z.strictObject({
  window: id,
  title: z.string(),
  status: windowStatus,
  /** People in the list when the window, or its early access, began. */
  waited: count,
  received: count,
  /** Followed the button of a message. */
  opened: count,
  /** Those who waited, and everyone, who began a paid order of the club during the window. */
  bought: count,
  boughtAll: count,
});
export const messageReview = z.strictObject({
  window: id,
  revision,
  token: id,
  messages: z.array(
    z.strictObject({
      key: messageKey,
      at: clock.nullable(),
      /** Whether it goes at its time, at once after the confirmation, or never. */
      sending: z.enum(["scheduled", "at_once", "never"]),
      /** Who would get it now. Those who have it already do not get a new text. */
      recipients: count,
      text: z.string(),
      button: z.strictObject({ label: z.string(), url: z.string() }).nullable(),
    }),
  ),
  audience: z.strictObject({
    waiting: count,
    receive: count,
    withoutConsent: count,
    stopped: count,
    withoutTelegram: count,
    members: count,
  }),
  warnings: z.array(z.enum(["sales_not_authorized", "nothing_to_send"])),
});
/** One person of the list as the domain knows them. Names come from the registry of people. */
export const waitlistPerson = z.strictObject({
  subject: z.string(),
  source: z.string().nullable(),
  via: z.enum(["bot", "site"]).nullable(),
  joinedAt: at,
  leftAt: at.nullable(),
  /** `none`: joined before the consent existed, or only on the site. No message goes. */
  consent: z.enum(["agreed", "none", "stopped"]),
  bought: z.boolean(),
  messages: z.array(
    z.strictObject({
      window: z.string(),
      message: messageKey,
      state: z.enum([
        "delivered",
        "waiting",
        "rejected",
        "unknown",
        "suppressed",
      ]),
      opened: z.boolean(),
      at: at.nullable(),
    }),
  ),
});
export type WaitlistPerson = z.infer<typeof waitlistPerson>;
const trialResult = z.strictObject({
  operationId: id,
  messages: z.array(
    z.strictObject({
      key: messageKey,
      outcome: z.enum(["delivered", "rejected", "unknown"]),
    }),
  ),
});
export function parseClubWindowsReply(
  command: ClubWindowsCommand,
  view: unknown,
): Record<string, unknown> {
  switch (command.action) {
    case "statistics":
      return z.strictObject({ windows: z.array(windowStatistics) }).parse(view);
    case "link":
      return z
        .strictObject({ source: z.literal(command.source), url: z.url() })
        .parse(view);
    case "reviewMessages":
      return messageReview
        .extend({ window: z.literal(command.window) })
        .parse(view);
    case "testMessages":
      return trialResult
        .extend({ operationId: z.literal(command.operationId) })
        .parse(view);
    case "state":
      return clubWindowsState.parse(view);
    case "saveMessages":
    case "confirmMessages":
    case "cancelMessages": {
      const state = clubWindowsState.parse(view);
      const saved = state.windows.find((w) => w.id === command.window);
      if (
        !saved?.messages ||
        (saved.messages.state === "approved") !==
          (command.action === "confirmMessages")
      )
        throw new Error("Different message plan");
      return state;
    }
    default: {
      const state = clubWindowsState.parse(view);
      if (state.revision !== command.revision + 1)
        throw new Error("Different enrollment revision");
      return state;
    }
  }
}
