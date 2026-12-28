import { z } from "zod";
import { sourceTag, contactId } from "./funnels.js";
import { studentAccountId } from "./support.js";
import { enrollmentMode } from "./club-enrollment.js";
import { waitlistPerson } from "./club-windows.js";

export const crmPath = "/api/v1/crm";
/** People who came to the bot without a tag of a funnel. No tag can be spelled like this. */
export const noSource = "(none)";
const sourceKey = z.union([sourceTag, z.literal(noSource)]);
export const audienceName = z.enum(["bot", "site", "club"]);
export const peopleFilter = z.enum([
  "reachable",
  "left",
  "blocked",
  "opened",
  "account",
  "subscriber",
  "full",
  "ending",
  "telegram",
  "email",
  "imported",
  "active",
]);
export const waitlistFilter = z.enum([
  "waiting",
  "reachable",
  "unreachable",
  "received",
  "unreceived",
  "bought",
  "left",
]);
/** An account, or a Telegram number for a person who has no account yet. */
export const personId = z.union([
  studentAccountId,
  z.string().regex(/^tg-[1-9]\d{0,15}$/),
]);
export const personKey = (telegram: string) => "tg-" + telegram;

const action = <T extends string>(name: T) =>
  z.strictObject({ action: z.literal(name) });
export const waitlistQuery = {
  /** Without a filter: everyone who waits now. */
  filter: waitlistFilter.optional(),
  offset: z.int().nonnegative().max(1_000_000).optional(),
};
export const crmCommands = [
  action("overview"),
  action("bot"),
  action("source").extend({ source: sourceKey }),
  action("people").extend({
    audience: audienceName,
    query: z.string().trim().max(100).optional(),
    filter: peopleFilter.optional(),
    source: sourceKey.optional(),
    offset: z.int().nonnegative().max(1_000_000).optional(),
  }),
  action("person").extend({ id: personId }),
  action("learning"),
  action("club"),
  action("sales"),
  action("waitlist").extend(waitlistQuery),
] as const;
export const crmCommand = z.discriminatedUnion("action", crmCommands);
export type CrmCommand = z.infer<typeof crmCommand>;

const count = z.int().nonnegative();
const at = z.iso.datetime();
const stage = z.enum([
  "started",
  "received",
  "opened",
  "account",
  "learning",
  "full",
  "club",
]);
export type Stage = z.infer<typeof stage>;
export const person = z.strictObject({
  id: personId,
  telegram: contactId.nullable(),
  account: studentAccountId.nullable(),
  name: z.string().nullable(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  source: z.string().nullable(),
  sources: z.array(z.string()),
  /** Whether the bot may write to the person. Null: they never started it. */
  reach: z.enum(["yes", "left", "blocked"]).nullable(),
  stage: stage.nullable(),
  entered: at.nullable(),
  registered: at.nullable(),
  active: at.nullable(),
  imported: z.boolean(),
  club: z
    .strictObject({
      since: at.nullable(),
      until: at.nullable(),
      /** false: full access without a purchase, moved from Inside or given by the author. */
      paid: z.boolean(),
    })
    .nullable(),
  paid: count,
});
export type Person = z.infer<typeof person>;

const totals = z.strictObject({
  people: count,
  today: count,
  yesterday: count,
  reachable: count,
  left: count,
  blocked: count,
  /** Those with full access who never bought the club. The steps of the funnels do not count them. */
  full: count,
});
/** New people of the bot by the source of their first entry. */
const growth = z.strictObject({
  days: z.array(z.strictObject({ at, sources: z.record(z.string(), count) })),
  hours: z.array(z.strictObject({ at, sources: z.record(z.string(), count) })),
});
export type Growth = z.infer<typeof growth>;
/** null: this step of the funnel cannot be measured, which is not the same as nobody. */
const steps = z.strictObject({
  started: count,
  received: count.nullable(),
  opened: count.nullable(),
  account: count,
  /** Bought the club at least once. */
  bought: count,
});
export const funnelRow = z.strictObject({
  source: sourceKey,
  title: z.string(),
  kind: z.enum(["app", "publication", "text", "none"]),
  stopped: z.boolean(),
  first: count,
  entries: count,
  /** People of the funnel with full access who never bought the club. Every other number leaves them out. */
  full: count,
  steps,
  reachable: count,
  left: count,
  lastEntry: at.nullable(),
});
export type FunnelRow = z.infer<typeof funnelRow>;
const attention = z.strictObject({
  kind: z.enum([
    "delivery_waiting",
    "undelivered",
    "charge_declined",
    "club_ending",
  ]),
  count,
});
/** Purchases of a month. Those returned later are counted, but bring no money. */
const month = z.strictObject({
  month: z.string(),
  amount: count,
  payments: count,
  returned: count,
});
/** The day of the first recorded opening of a mini app. Earlier ones were not kept. */
const appsSince = at.nullable();

/** Every report carries the counters of the menu and the titles of the funnels it names. */
const context = {
  menu: z.strictObject({
    bot: count,
    funnels: count,
    accounts: count,
    members: count,
  }),
  titles: z.record(z.string(), z.string()),
};
export type CrmContext = z.infer<z.ZodObject<typeof context>>;

export const overviewView = z.strictObject({
  ...context,
  bot: totals,
  accounts: z.strictObject({ total: count, week: count, active: count }),
  /** Who pays for the club now, and who has it without a purchase. */
  members: count,
  full: count,
  revenue: z.strictObject({ month: count, previous: count }),
  enrollment: enrollmentMode,
  growth,
  steps,
  funnels: z.array(funnelRow),
  attention: z.array(attention),
  appsSince,
});
export const botView = z.strictObject({
  ...context,
  bot: totals,
  growth,
  funnels: z.array(funnelRow),
  appsSince,
  /** Messages of the last week that did not arrive or may not have arrived. */
  undelivered: z.array(
    z.strictObject({
      person: person.nullable(),
      kind: z.string(),
      state: z.enum(["rejected", "unknown"]),
      at,
    }),
  ),
});
export const sourceView = z.strictObject({
  ...context,
  funnel: funnelRow,
  growth,
  message: z
    .strictObject({ text: z.string(), button: z.string().nullable() })
    .nullable(),
  appsSince,
});
export const peoplePage = 50;
export const peopleView = z.strictObject({
  ...context,
  total: count,
  counts: z.partialRecord(peopleFilter, count),
  found: count,
  offset: count,
  rows: z.array(person).max(peoplePage),
});
export const personView = z.strictObject({
  ...context,
  person,
  history: z.array(
    z.strictObject({
      kind: z.string(),
      at,
      source: z.string().nullable(),
      title: z.string().nullable(),
      /** Steps left out between this one and the next, older one. */
      skipped: count,
    }),
  ),
});
export const learningView = z.strictObject({
  ...context,
  days: z.array(z.strictObject({ day: z.string(), people: count })),
  week: count,
  month: count,
  courses: z.array(
    z.strictObject({ id: z.string(), title: z.string(), people: count }),
  ),
  lessons: z.array(
    z.strictObject({ id: z.string(), title: z.string(), people: count }),
  ),
});
export const membersView = z.strictObject({
  ...context,
  /** Who pays for the club now, and who has it without a purchase. */
  members: count,
  full: count,
  ending: count,
  /** People who joined and left since the start of this month. */
  joined: count,
  gone: count,
  /** Of the members at the start of the last full month, those who had a place at its end. */
  retained: z.strictObject({ month: z.string(), before: count, kept: count }),
  /** People with any access whom Telegram has confirmed in a closed group. */
  chats: count,
  waiting: count,
  enrollment: enrollmentMode,
  subscriptions: z.strictObject({
    active: count,
    cancelled: count,
    declined: count,
  }),
  /** `kept[n]` people of the month were still members at the end of the nth month after it. */
  cohorts: z.array(
    z.strictObject({ month: z.string(), buyers: count, kept: z.array(count) }),
  ),
  declined: z.array(z.strictObject({ person, amount: count })),
});
export const salesView = z.strictObject({
  ...context,
  months: z.array(month),
  buyers: count,
  sources: z.array(
    z.strictObject({
      source: z.string().nullable(),
      title: z.string(),
      buyers: count,
      amount: count,
    }),
  ),
  payments: z.array(
    z.strictObject({
      order: z.uuid(),
      person: person.nullable(),
      title: z.string(),
      amount: count,
      at,
      refunded: z.boolean(),
      renewal: z.boolean(),
      source: z.string().nullable(),
    }),
  ),
});
export const waitlistView = z.strictObject({
  ...context,
  counts: z.record(waitlistFilter, count),
  found: count,
  offset: count,
  rows: z
    .array(
      waitlistPerson.omit({ subject: true, stopped: true }).extend({
        /** Whether the bot may write about sales. null: has left the list. */
        reach: z.enum(["yes", "left", "blocked", "no_telegram"]).nullable(),
        /** null: the author, or a person who has never written to the bot. */
        person: person.nullable(),
      }),
    )
    .max(peoplePage),
});
export const crmViews = {
  waitlist: waitlistView,
  overview: overviewView,
  bot: botView,
  source: sourceView,
  people: peopleView,
  person: personView,
  learning: learningView,
  club: membersView,
  sales: salesView,
};
export type CrmView<A extends CrmCommand["action"]> = z.infer<
  (typeof crmViews)[A]
>;
/** A report before the counters of the menu are added to it. */
export type CrmReport<A extends CrmCommand["action"]> = Omit<
  CrmView<A>,
  keyof CrmContext
>;
