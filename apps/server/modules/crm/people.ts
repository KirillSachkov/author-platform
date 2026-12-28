import {
  noSource,
  peoplePage,
  personKey,
  type FunnelRow,
  type Growth,
  type CrmReport,
  type Person,
  type CrmCommand,
} from "../../../../packages/contracts/crm.js";
import { botCommands } from "../../../../packages/contracts/funnels.js";

/** What the owners of the data report about their part. This module only joins it. */
export interface Facts {
  now: Date;
  author: string | null;
  owners: ReadonlyMap<string, string>;
  accounts: {
    id: string;
    email: string | null;
    telegram: string | null;
    registered: Date;
    imported: boolean;
  }[];
  entries: {
    person: string;
    contact: string;
    source: string | null;
    first: Date;
    last: Date;
    entries: number;
  }[];
  active: ReadonlyMap<string, Date>;
  contacts: { id: string; reach: "yes" | "left" | "blocked" }[];
  profiles: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    username: string | null;
  }[];
  received: { id: string; source: string }[];
  read: { id: string; source: string; first: Date }[];
  opens: { id: string; app: string; source: string | null; first: Date }[];
  sources: {
    source: string;
    title: string;
    kind: FunnelRow["kind"];
    app: string | null;
    stopped: boolean;
  }[];
  visited: ReadonlyMap<string, Date>;
  learned: ReadonlySet<string>;
  /** Accounts whose place is renewed by itself. */
  renewing: ReadonlySet<string>;
  /** Places bought here, also the past ones. */
  club: {
    account: string;
    since: Date | null;
    until: Date | null;
    active: boolean;
  }[];
  /** Those who have the club without a purchase: moved from Inside or given by the author. */
  full: Facts["club"];
  payments: {
    account: string;
    amount: number;
    refunded: boolean;
    club: boolean;
  }[];
}
interface Visit {
  first: Date;
  last: Date;
  entries: number;
  received: boolean;
  opened: boolean;
}
export type Known = Person & {
  contact: string | null;
  visits: ReadonlyMap<string, Visit>;
  /** Has bought the club at least once, even if the place has ended. */
  bought: boolean;
  /** The place in the club ends within a week and will not be renewed by itself. */
  ending: boolean;
};

const day = 86_400_000;
const week = 7 * day;
const latest = (...dates: (Date | null | undefined)[]) =>
  dates.reduce<Date | null>(
    (last, date) => (date && (!last || date > last) ? date : last),
    null,
  );
const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const pairs = (rows: { id: string; source: string | null }[]) =>
  new Set(rows.map((r) => r.id + "/" + (r.source ?? noSource)));

export function joinPeople(facts: Facts): Known[] {
  const owner = (account: string) => facts.owners.get(account) ?? account;
  const accounts = new Map(
    facts.accounts.flatMap((a) =>
      a.telegram ? [[a.telegram, a] as const] : [],
    ),
  );
  const contacts = new Map(facts.contacts.map((c) => [c.id, c]));
  const profiles = new Map(facts.profiles.map((p) => [p.id, p]));
  const received = pairs(facts.received);
  const opened = pairs([...facts.read, ...facts.opens]);
  const places = new Map(
    [
      ...facts.full.map((c) => ({ ...c, paid: false })),
      ...facts.club.map((c) => ({ ...c, paid: true })),
    ]
      .filter((c) => c.active)
      .map((c) => [owner(c.account), c]),
  );
  const buyers = new Set(
    facts.payments
      .filter((p) => p.club && !p.refunded)
      .map((p) => owner(p.account)),
  );
  const paid = new Map<string, number>();
  for (const p of facts.payments)
    if (!p.refunded)
      paid.set(owner(p.account), (paid.get(owner(p.account)) ?? 0) + p.amount);

  const bot = new Map<
    string,
    { contact: string; visits: Map<string, Visit> }
  >();
  for (const e of [...facts.entries].sort((a, b) => +a.first - +b.first)) {
    const known = bot.get(e.person) ?? {
      contact: e.contact,
      visits: new Map(),
    };
    const source = e.source ?? noSource;
    const key = e.person + "/" + source;
    known.visits.set(source, {
      first: e.first,
      last: e.last,
      entries: e.entries,
      received: received.has(key),
      opened: opened.has(key),
    });
    bot.set(e.person, known);
  }

  function person(
    telegram: string | null,
    account: Facts["accounts"][number] | undefined,
  ): Known {
    const entry = telegram ? bot.get(telegram) : undefined;
    const visits = entry?.visits ?? new Map<string, Visit>();
    const profile = telegram ? profiles.get(telegram) : undefined;
    const contact = telegram ? contacts.get(telegram) : undefined;
    const term = account && places.get(account.id);
    const all = [...visits.values()];
    return {
      id: account?.id ?? personKey(telegram!),
      telegram,
      account: account?.id ?? null,
      name:
        [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") ||
        null,
      username: profile?.username ?? null,
      email: account?.email ?? null,
      source: entry ? [...visits.keys()][0]! : null,
      sources: [...visits.keys()],
      // Whoever started the bot may be written to until they leave.
      reach: entry ? (contact?.reach ?? "yes") : null,
      stage: term
        ? term.paid
          ? "club"
          : "full"
        : account
          ? facts.learned.has(account.id)
            ? "learning"
            : "account"
          : all.some((v) => v.opened)
            ? "opened"
            : all.some((v) => v.received)
              ? "received"
              : entry
                ? "started"
                : null,
      entered: iso(all[0]?.first),
      registered: iso(account?.registered),
      active: iso(
        latest(
          entry && facts.active.get(entry.contact),
          account && facts.visited.get(account.id),
        ),
      ),
      imported: account?.imported ?? false,
      club: term
        ? { since: iso(term.since), until: iso(term.until), paid: term.paid }
        : null,
      bought: !!account && buyers.has(account.id),
      paid: (account && paid.get(account.id)) ?? 0,
      contact: entry?.contact ?? null,
      visits,
      ending:
        !!account &&
        !!term?.until &&
        +term.until < +facts.now + week &&
        !facts.renewing.has(account.id),
    };
  }
  const people = facts.accounts.map((a) => person(a.telegram, a));
  for (const telegram of bot.keys())
    if (!accounts.has(telegram)) people.push(person(telegram, undefined));
  // The author tries the bot and the lessons too. That is not the audience.
  return people.filter((p) => !facts.author || p.account !== facts.author);
}
export function publicPerson(known: Known): Person {
  const { contact, visits, ending, bought, ...person } = known;
  void [contact, visits, ending, bought];
  return person;
}

const zone = 3 * 3_600_000;
export const moscowDate = (at: Date) =>
  new Date(+at + zone).toISOString().slice(0, 10);
/** The start of the Moscow day, `back` days ago. */
export function moscowDay(now: Date, back = 0) {
  return new Date(Math.floor((+now + zone) / day - back) * day - zone);
}
export function moscowMonth(now: Date, back = 0) {
  const local = new Date(+now + zone);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back, 1) - zone,
  );
}
export const monthName = (from: Date) => moscowDate(from).slice(0, 7);

export function growthOf(people: Known[], now: Date, source?: string): Growth {
  const arrivals = people.flatMap((p) => {
    const first = source ? p.visits.get(source)?.first : p.entered;
    return first ? [{ at: +new Date(first), source: source ?? p.source! }] : [];
  });
  const count = (from: Date, length: number) => {
    const sources: Record<string, number> = {};
    for (const a of arrivals)
      if (a.at >= +from && a.at < +from + length)
        sources[a.source] = (sources[a.source] ?? 0) + 1;
    return { at: from.toISOString(), sources };
  };
  const hour = day / 24;
  const current = Math.floor(+now / hour) * hour;
  return {
    days: Array.from({ length: 14 }, (_, i) =>
      count(moscowDay(now, 13 - i), day),
    ),
    hours: Array.from({ length: 24 }, (_, i) =>
      count(new Date(current - (23 - i) * hour), hour),
    ),
  };
}
export function botTotals(people: Known[], now: Date) {
  const bot = people.filter((p) => p.entered);
  const since = (from: Date, to?: Date) =>
    bot.filter(
      (p) =>
        p.entered! >= from.toISOString() &&
        (!to || p.entered! < to.toISOString()),
    ).length;
  const reach = (value: Person["reach"]) =>
    bot.filter((p) => p.reach === value).length;
  return {
    people: bot.length,
    today: since(moscowDay(now)),
    yesterday: since(moscowDay(now, 1), moscowDay(now)),
    reachable: reach("yes"),
    left: reach("left"),
    blocked: reach("blocked"),
    full: bot.filter(outsideFunnels).length,
  };
}
export const hasFullAccess = (p: Person) => !!p.club && !p.club.paid;
const commands = new Map<string, string>(
  botCommands.flatMap((c) => ("source" in c ? [[c.source, c.command]] : [])),
);
/** One chain may serve several links, and its title alone does not tell them apart. The first
 *  link used keeps the title, a command of the bot is named by itself, the others show their tag. */
export function sourceTitles(
  sources: { source: string; title: string }[],
  entries: { source: string | null; first: Date }[],
) {
  const used = (source: string) =>
    Math.min(
      ...entries.filter((e) => e.source === source).map((e) => +e.first),
      Number.MAX_SAFE_INTEGER,
    );
  const taken = new Set<string>();
  return new Map(
    [...sources]
      .sort(
        (a, b) =>
          used(a.source) - used(b.source) || a.source.localeCompare(b.source),
      )
      .map(({ source, title }) => {
        const command = commands.get(source);
        if (command) return [source, "Команда /" + command] as const;
        const name = taken.has(title) ? title + " · " + source : title;
        taken.add(title);
        return [source, name] as const;
      }),
  );
}

/** The club is open to them without a subscription, so no funnel can sell it to them. A sale made
 *  before the author gave the place stays a sale. */
export const outsideFunnels = (p: Known) => hasFullAccess(p) && !p.bought;
export const isSubscriber = (p: Person) => !!p.club?.paid;
/** Everyone counts once per step, whichever funnel brought them to it. Those with full access
 *  who never bought the club are left out. */
export function stepsOf(people: Known[], source?: string) {
  const visits = (p: Known) =>
    source ? [p.visits.get(source)] : [...p.visits.values()];
  const bot = people.filter(
    (p) =>
      !outsideFunnels(p) && (source ? p.visits.has(source) : p.visits.size),
  );
  const reached = (step: (p: Known) => unknown) => bot.filter(step).length;
  return {
    started: bot.length,
    received: reached((p) => visits(p).some((v) => v?.received)),
    opened: reached((p) => visits(p).some((v) => v?.opened)),
    account: reached((p) => p.account),
    bought: reached((p) => p.bought),
  };
}
export function funnelRows(people: Known[], facts: Facts): FunnelRow[] {
  const known = new Set(facts.sources.map((s) => s.source));
  const plain = {
    source: noSource,
    title: "Без метки",
    kind: "none" as const,
    app: null,
    stopped: false,
  };
  const buyers = people.filter((p) => !outsideFunnels(p));
  const used = people.some((p) => p.visits.has(noSource));
  return [...facts.sources, ...(used && !known.has(noSource) ? [plain] : [])]
    .map(({ source, title, kind, app, stopped }) => {
      const visitors = buyers.filter((p) => p.visits.has(source));
      const visits = visitors.map((p) => p.visits.get(source)!);
      const steps = stepsOf(people, source);
      // A text is read in the chat. An app counts since it first told about an opening.
      const measured =
        kind === "publication" || facts.opens.some((o) => o.app === app);
      return {
        source,
        title,
        kind,
        stopped,
        first: visitors.filter((p) => p.source === source).length,
        entries: visits.reduce((n, v) => n + v.entries, 0),
        steps: {
          ...steps,
          received: kind === "none" ? null : steps.received,
          opened: measured ? steps.opened : null,
        },
        full: people.filter((p) => p.visits.has(source) && outsideFunnels(p))
          .length,
        reachable: visitors.filter((p) => p.reach === "yes").length,
        left: visitors.filter((p) => p.reach === "left").length,
        lastEntry: iso(latest(...visits.map((v) => v.last))),
      };
    })
    .sort(
      (a, b) =>
        b.steps.started - a.steps.started || a.source.localeCompare(b.source),
    );
}

type PeopleCommand = Extract<CrmCommand, { action: "people" }>;
export const activeThisWeek = (p: Person, now: Date) =>
  p.active !== null && Date.parse(p.active) > +now - week;
const filters: Record<
  NonNullable<PeopleCommand["filter"]>,
  (p: Known, now: Date, source?: string) => boolean
> = {
  reachable: (p) => p.reach === "yes",
  left: (p) => p.reach === "left",
  blocked: (p) => p.reach === "blocked",
  opened: (p, _now, source) =>
    source
      ? !!p.visits.get(source)?.opened
      : [...p.visits.values()].some((v) => v.opened),
  account: (p) => !!p.account,
  subscriber: isSubscriber,
  full: hasFullAccess,
  ending: (p) => p.ending,
  telegram: (p) => !!p.telegram,
  email: (p) => !!p.email,
  imported: (p) => p.imported,
  active: activeThisWeek,
};
const order: Record<PeopleCommand["audience"], (p: Known) => string> = {
  bot: (p) => p.entered ?? "",
  site: (p) => p.active ?? p.registered ?? "",
  club: (p) => p.club?.since ?? "",
};
export function peopleList(
  people: Known[],
  command: PeopleCommand,
  now: Date,
): CrmReport<"people"> {
  const { audience, filter, source, offset = 0 } = command;
  const base = people.filter((p) =>
    audience === "bot"
      ? p.entered && (!source || (p.visits.has(source) && !outsideFunnels(p)))
      : audience === "site"
        ? p.account
        : p.club,
  );
  const words = (command.query ?? "")
    .toLowerCase()
    .replace(/^@/, "")
    .split(/\s+/)
    .filter(Boolean);
  const matches = (p: Known) => {
    const text = [p.name, p.username, p.email, p.telegram, p.account]
      .join(" ")
      .toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const found = base
    .filter((p) => (!filter || filters[filter](p, now, source)) && matches(p))
    .sort(
      (a, b) =>
        order[audience](b).localeCompare(order[audience](a)) ||
        a.id.localeCompare(b.id),
    );
  return {
    total: base.length,
    counts: Object.fromEntries(
      Object.entries(filters).map(([name, test]) => [
        name,
        base.filter((p) => test(p, now, source)).length,
      ]),
    ),
    found: found.length,
    offset,
    rows: found.slice(offset, offset + peoplePage).map(publicPerson),
  };
}
