import {
  crmCommand,
  noSource,
  type CrmReport,
} from "../packages/contracts/crm.js";
import {
  cohorts,
  membership,
  revenue,
} from "../apps/server/modules/crm/club.js";
import {
  botTotals,
  funnelRows,
  growthOf,
  joinPeople,
  moscowDay,
  peopleList,
  publicPerson,
  stepsOf,
  type Facts,
} from "../apps/server/modules/crm/people.js";

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const author = uuid(1);
const hour = 3_600_000;
const day = 24 * hour;
const names = ["Анна", "Борис", "Вера", "Глеб", "Дина", "Егор", "Жанна"];
const surnames = ["Тестова", "Примерный", "Образцова", "Пробный"];

export const noFacts = (now: Date): Facts => ({
  now,
  author,
  owners: new Map(),
  accounts: [],
  entries: [],
  active: new Map(),
  contacts: [],
  profiles: [],
  received: [],
  read: [],
  opens: [],
  sources: [],
  views: new Map(),
  visited: new Map(),
  learned: new Set(),
  renewing: new Set(),
  club: [],
  full: [],
  payments: [],
});

/** An invented audience: 180 people of the bot, 60 accounts, 12 places in the club. */
export function sampleFacts(now: Date): Facts {
  const facts = noFacts(now);
  const sources = ["tier", "guide", "models", null];
  facts.sources = [
    {
      source: "tier",
      title: "Тир-лист <моделей>",
      kind: "app",
      app: "/tier/",
      stopped: false,
    },
    {
      source: "guide",
      title: "Гайд по агентам",
      kind: "publication",
      app: null,
      stopped: false,
    },
    {
      source: "models",
      title: "Команда /models",
      kind: "app",
      app: "/tier/",
      stopped: true,
    },
  ];
  facts.views = new Map([["tier", 4200]]);
  const active = new Map<string, Date>();
  for (let i = 0; i < 180; i++) {
    const person = String(7000 + i);
    const source =
      sources[i % 9 < 5 ? 0 : i % 9 < 7 ? 1 : i % 9 === 7 ? 2 : 3]!;
    const first = new Date(+now - ((i * i * 0.21) % 330) * hour - i * 60_000);
    facts.entries.push({
      person,
      contact: uuid(7000 + i),
      source,
      first,
      last: first,
      entries: 1 + (i % 3 === 0 ? 1 : 0),
    });
    active.set(uuid(7000 + i), first);
    if (source) {
      if (i % 11) facts.received.push({ id: person, source });
      if (source === "guide" && i % 3)
        facts.read.push({ id: person, source, first });
      if (source === "tier" && i % 4 === 0)
        facts.opens.push({ id: person, app: "/tier/", source, first });
      facts.contacts.push({
        id: person,
        reach: i % 25 === 4 ? "left" : i % 25 === 9 ? "blocked" : "yes",
      });
    }
    // Every seventh person has no username, and one has hidden everything.
    if (i !== 5)
      facts.profiles.push({
        id: person,
        firstName: names[i % names.length]!,
        lastName: i % 2 ? surnames[i % surnames.length]! : null,
        username: i % 7 ? "sample_" + i : null,
      });
  }
  facts.active = active;
  const visited = new Map<string, Date>();
  for (let i = 0; i < 60; i++) {
    const id = uuid(100 + i);
    facts.accounts.push({
      id,
      email: i % 10 === 9 ? null : `reader-${i}@example.test`,
      telegram: i < 20 ? String(7000 + i * 3) : i % 10 === 9 ? "9" + i : null,
      registered: new Date(+now - i * 2 * day),
      imported: i >= 30,
    });
    if (i % 3 === 0) visited.set(id, new Date(+now - i * 5 * hour));
  }
  facts.visited = visited;
  facts.learned = new Set([...visited.keys()].filter((_, i) => i % 4));
  facts.club = Array.from({ length: 14 }, (_, i) => ({
    account: uuid(100 + i * 2),
    since: new Date(+now - (i * 9 + 1) * day),
    until:
      i % 6 === 5 ? null : new Date(+now + (i < 12 ? i * 9 + 3 : -2) * day),
    active: i < 12,
  }));
  facts.full = [105, 121, 131].map((n) => ({
    account: uuid(n),
    since: new Date(+now - day),
    until: null,
    active: true,
  }));
  // Half of the places are renewed by themselves.
  facts.renewing = new Set(
    facts.club.filter((_, i) => i % 2).map((c) => c.account),
  );
  facts.payments = facts.club.slice(0, 9).map(({ account }, i) => ({
    account,
    amount: 490_000,
    refunded: i === 8,
    club: true,
  }));
  return facts;
}

/** Answers the pages of the CRM as the API does, over the invented audience. */
export function crmReply(
  input: unknown,
  now = new Date(),
  facts = sampleFacts(now),
) {
  const command = crmCommand.parse(input);
  const people = joinPeople(facts);
  const bot = botTotals(people, now);
  const first = facts.opens.map((o) => o.first).sort((a, b) => +a - +b)[0];
  const appsSince = first?.toISOString() ?? null;
  const payments = facts.payments.map((p, i) => ({
    ...p,
    at: new Date(+now - i * 24 * day),
  }));
  const months = revenue(payments, now, 24);
  const shared = { funnels: funnelRows(people, facts), appsSince };
  const reports = {
    overview: (): CrmReport<"overview"> => ({
      ...shared,
      bot,
      accounts: { total: facts.accounts.length, week: 4, active: 21 },
      members: 12,
      full: 3,
      revenue: {
        month: months.at(-1)!.amount,
        previous: months.at(-2)!.amount,
      },
      enrollment: "closed",
      growth: growthOf(people, now),
      steps: stepsOf(people),
      attention: bot.people
        ? [
            { kind: "delivery_waiting", count: 3 },
            { kind: "charge_declined", count: 1 },
          ]
        : [],
    }),
    bot: (): CrmReport<"bot"> => ({
      ...shared,
      bot,
      growth: growthOf(people, now),
      undelivered: people
        .filter((p) => p.reach === "left")
        .slice(0, 2)
        .map((p, i) => ({
          person: publicPerson(p),
          kind: i ? "broadcast" : "material",
          state: i ? "unknown" : "rejected",
          at: now.toISOString(),
        })),
    }),
    source: (): CrmReport<"source"> | null => {
      const source = command.action === "source" ? command.source : "";
      const funnel = shared.funnels.find((f) => f.source === source);
      return funnel
        ? {
            funnel,
            growth: growthOf(people, now, source),
            message: { text: "Держи тир-лист.\nОн внутри.", button: "Открыть" },
            appsSince,
          }
        : null;
    },
    people: () =>
      command.action === "people" ? peopleList(people, command, now) : null,
    person: (): CrmReport<"person"> | null => {
      const id = command.action === "person" ? command.id : "";
      const known = people.find((p) => p.id === id);
      return known
        ? {
            person: publicPerson(known),
            history: [
              {
                kind: "app.opened",
                at: now.toISOString(),
                source: "tier",
                title: null,
                skipped: 12,
              },
              {
                kind: "bot.entered",
                at: known.entered ?? now.toISOString(),
                source: known.source,
                title: null,
                skipped: 0,
              },
            ],
          }
        : null;
    },
    learning: (): CrmReport<"learning"> => ({
      days: Array.from({ length: 14 }, (_, i) => ({
        day: new Date(+moscowDay(now, 13 - i) + 3 * hour)
          .toISOString()
          .slice(0, 10),
        people: (i * 7) % 11,
      })),
      week: 16,
      month: 31,
      courses: [
        { id: uuid(500), title: "Первый проект с агентом", people: 24 },
        { id: uuid(501), title: "Звук", people: 9 },
      ],
      lessons: [
        { id: uuid(510), title: "Чистый <голос>", people: 21 },
        { id: uuid(511), title: "Настройка", people: 13 },
      ],
    }),
    club: (): CrmReport<"club"> => ({
      members: 12,
      full: 3,
      ending: people.filter((p) => p.ending).length,
      ...membership(facts.club, now),
      chats: 9,
      waiting: 0,
      enrollment: "closed",
      subscriptions: { active: 7, cancelled: 2, declined: 1 },
      cohorts: cohorts(facts.club, now),
      declined: people
        .filter((p) => p.club?.paid)
        .slice(0, 1)
        .map((p) => ({ person: publicPerson(p), amount: 490_000 })),
    }),
    waitlist: (): CrmReport<"waitlist"> => ({
      counts: {
        waiting: 2,
        agreed: 1,
        silent: 1,
        received: 1,
        unreceived: 1,
        bought: 0,
        left: 0,
      },
      found: 2,
      offset: 0,
      rows: people.slice(0, 2).map((p, i) => ({
        person: publicPerson(p),
        source: i ? null : "spring",
        via: i ? "site" : "bot",
        joinedAt: now.toISOString(),
        leftAt: null,
        consent: i ? "none" : "agreed",
        bought: false,
        messages: i
          ? []
          : [
              {
                window: "Весна <1>",
                message: "opening",
                state: "delivered",
                opened: true,
                at: now.toISOString(),
              },
            ],
      })),
    }),
    sales: (): CrmReport<"sales"> => ({
      months,
      buyers: 8,
      sources: [
        {
          source: "tier",
          title: "Тир-лист <моделей>",
          buyers: 5,
          amount: 2_450_000,
        },
        {
          source: null,
          title: "Источник неизвестен",
          buyers: 3,
          amount: 1_470_000,
        },
      ],
      payments: payments.map((p, i) => {
        const buyer = people.find((k) => k.account === p.account);
        return {
          order: uuid(700 + i),
          person: buyer ? publicPerson(buyer) : null,
          title: "Клуб <на месяц>",
          amount: p.amount,
          at: p.at.toISOString(),
          refunded: p.refunded,
          renewal: i % 2 === 1,
          source: i % 3 ? "tier" : null,
        };
      }),
    }),
  };
  const report = reports[command.action]();
  return (
    report && {
      ...report,
      menu: {
        bot: bot.people,
        funnels: facts.sources.length,
        accounts: facts.accounts.length,
        members: people.filter((p) => p.club?.paid).length,
      },
      titles: Object.fromEntries([
        ...facts.sources.map((s) => [s.source, s.title]),
        [noSource, "Без метки"],
      ]) as Record<string, string>,
    }
  );
}

const clock = (utc: string, local: string) => ({ utc, local });
const nobody = {
  delivered: 0,
  rejected: 0,
  unknown: 0,
  suppressed: 0,
  waiting: 0,
};
const spring = {
  id: uuid(271),
  title: "Весна <1>",
  mode: "open",
  status: "open",
  startsAt: clock("2030-01-02T07:00:00.000Z", "2030-01-02 10:00"),
  endsAt: clock("2030-01-05T07:00:00.000Z", "2030-01-05 10:00"),
  earlyAt: null,
  after: "waitlist",
  messages: {
    revision: 1,
    state: "approved",
    items: [
      {
        key: "opening",
        enabled: true,
        when: { from: "start", minutes: 0 },
        text: "Открыли <b>",
        button: { label: "В клуб" },
        at: clock("2030-01-02T07:00:00.000Z", "2030-01-02 10:00"),
        outcomes: { ...nobody, delivered: 2 },
      },
    ],
  },
};
/** The sales windows as the API reports them to the page of the waitlist. */
export const windowsReply = (action: string): object =>
  action === "statistics"
    ? {
        windows: [
          {
            window: spring.id,
            title: spring.title,
            status: "open",
            waited: 5,
            received: 2,
            opened: 1,
            bought: 1,
            boughtAll: 3,
          },
        ],
      }
    : {
        revision: 7,
        timeZone: "Europe/Moscow",
        now: clock("2030-01-03T07:00:00.000Z", "2030-01-03 10:00"),
        mode: "waitlist",
        effective: "closed",
        next: { at: spring.endsAt, mode: "waitlist" },
        payment: {
          authorized: false,
          open: false,
          explanation: "Нет разрешения владельца.",
        },
        invitation: null,
        list: { waiting: 5, agreed: 2, withoutConsent: 2, stopped: 1 },
        windows: [spring],
      };
