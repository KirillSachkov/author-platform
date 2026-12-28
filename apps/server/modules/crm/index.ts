import {
  crmCommand,
  noSource,
  peoplePage,
  waitlistFilter,
  type CrmCommand,
  type CrmReport,
  type CrmContext,
} from "../../../../packages/contracts/crm.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  activeClubAccounts,
  clubTerms,
  publicationReaders,
} from "../access/index.js";
import {
  botEntries,
  orderSources,
  personHistory,
  siteVisits,
} from "../activity/index.js";
import { programmeTitles } from "../catalogue/index.js";
import {
  clubEnrollment,
  salesFacts,
  waitlistPeople,
} from "../commerce/index.js";
import { confirmedMembers } from "../community/index.js";
import { authorizeAuthor } from "../delegation/index.js";
import { funnelPeople } from "../funnels/index.js";
import { audience } from "../identity/index.js";
import { publishedMaterialTitles } from "../materials/index.js";
import { cohorts, membership, revenue, splitTerms } from "./club.js";
import {
  activeThisWeek,
  botTotals,
  funnelRows,
  growthOf,
  hasFullAccess,
  isSubscriber,
  joinPeople,
  moscowDate,
  moscowDay,
  outsideFunnels,
  peopleList,
  publicPerson,
  sourceTitles,
  stepsOf,
  type Facts,
  type Known,
} from "./people.js";

const day = 86_400_000;
const error = (status: number, error: string) =>
  Response.json({ error }, { status });

async function gather() {
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  // The author is known only after identity answers, the rest is read together.
  const identity = await audience();
  const [entries, funnels, read, visits, club, money] = await Promise.all([
    botEntries(bot),
    funnelPeople(),
    publicationReaders(bot),
    siteVisits(identity.author),
    clubTerms(),
    salesFacts(),
  ]);
  const owner = (account: string) => identity.owners.get(account) ?? account;
  // The author tries the shop too. That is neither money nor a member.
  const others = <T extends { account: string }>(rows: T[]) =>
    rows
      .map((row) => ({ ...row, account: owner(row.account) }))
      .filter((row) => row.account !== identity.author);
  const payments = others(money.payments);
  // The newest agreement of an account decides. The rows arrive newest first. One that was
  // never paid changed nothing: the card was refused or the person gave up.
  const sold = new Map<string, { at: Date; kept: boolean }>();
  for (const p of payments)
    if (p.club)
      sold.set(p.order, {
        at: p.at,
        kept: !p.refunded || !!sold.get(p.order)?.kept,
      });
  const agreements = new Map<string, (typeof money.subscriptions)[number]>();
  for (const s of others(money.subscriptions))
    if ((s.paid || s.state === "active") && !agreements.has(s.account))
      agreements.set(s.account, s);
  const titles = sourceTitles(
    funnels.sources.map(({ source, content }) => ({
      source,
      title: content.title,
    })),
    entries.entries,
  );
  const facts: Facts = {
    now: new Date(),
    ...identity,
    ...entries,
    ...funnels,
    sources: funnels.sources.map(({ source, stopped, content, app }) => ({
      source,
      app,
      title: titles.get(source)!,
      stopped,
      kind:
        "app" in content.material
          ? "app"
          : "publicationId" in content.material
            ? "publication"
            : "text",
    })),
    read,
    visited: visits.last,
    learned: visits.learned,
    renewing: new Set(
      [...agreements.values()]
        .filter((s) => s.state === "active")
        .map((s) => s.account),
    ),
    // A place bought for life has no period. It began with its payment.
    ...splitTerms(
      others(club).map((c) => ({
        ...c,
        since: c.since ?? sold.get(c.purchase)?.at ?? null,
      })),
      sold,
    ),
    payments,
  };
  return {
    facts,
    people: joinPeople(facts),
    funnels,
    visits,
    payments,
    agreements,
  };
}
type Gathered = Awaited<ReturnType<typeof gather>>;

const clubSize = (people: Known[]) => ({
  members: people.filter(isSubscriber).length,
  full: people.filter(hasFullAccess).length,
});
const appsSince = ({ facts }: Gathered, app?: string | null) =>
  facts.opens
    .filter((o) => !app || o.app === app)
    .map((o) => o.first)
    .sort((a, b) => +a - +b)[0]
    ?.toISOString() ?? null;

/** Renewals the bank refused within a month, unless the person has paid in another way since.
 *  A first payment that failed made nobody a member. */
const declinedCharges = ({ agreements, payments, facts }: Gathered) =>
  [...agreements.values()].filter(
    ({ account, state, stopped }) =>
      state === "declined" &&
      stopped &&
      +stopped > +facts.now - 30 * day &&
      !payments.some((p) => p.club && p.account === account && p.at > stopped),
  );
/** What did not reach people during the week. The author's own trials are left out. */
function undelivered({ facts, funnels }: Gathered) {
  const own = facts.accounts.find((a) => a.id === facts.author)?.telegram;
  return funnels.undelivered.filter((d) => d.id !== own);
}
function visitors({ people, facts, visits }: Gathered, period: number) {
  return people.filter((p) => {
    const last = p.account && visits.last.get(p.account);
    return last && +last > +facts.now - period;
  }).length;
}

async function overview(data: Gathered): Promise<CrmReport<"overview">> {
  const { facts, people, funnels, payments } = data;
  const { now } = facts;
  const accounts = people.filter((p) => p.registered);
  const [previous, month] = revenue(payments, now, 2);
  const bot = botTotals(people, now);
  const weekAgo = moscowDay(now, 6).toISOString();
  return {
    bot,
    accounts: {
      total: accounts.length,
      week: accounts.filter((p) => !p.imported && p.registered! >= weekAgo)
        .length,
      active: accounts.filter((p) => activeThisWeek(p, now)).length,
    },
    ...clubSize(people),
    revenue: { month: month!.amount, previous: previous!.amount },
    enrollment: (await clubEnrollment())!.effective,
    growth: growthOf(people, now),
    steps: stepsOf(people),
    funnels: funnelRows(people, facts),
    attention: (
      [
        ["delivery_waiting", funnels.waiting],
        ["charge_declined", declinedCharges(data).length],
        ["club_ending", people.filter((p) => p.ending).length],
        ["undelivered", undelivered(data).length],
      ] as const
    ).flatMap(([kind, count]) => (count ? [{ kind, count }] : [])),
    appsSince: appsSince(data),
  };
}
function source(data: Gathered, name: string): CrmReport<"source"> | null {
  const { facts, people, funnels } = data;
  const funnel = funnelRows(people, facts).find((f) => f.source === name);
  if (!funnel) return null;
  const { content, app } = funnels.sources.find((s) => s.source === name) ?? {};
  const step = content?.steps.find((s) => s.id === content.first);
  return {
    funnel,
    growth: growthOf(
      people.filter((p) => !outsideFunnels(p)),
      facts.now,
      name,
    ),
    message:
      content && step
        ? {
            text: step.text,
            button:
              "app" in content.material ? content.material.app.label : null,
          }
        : null,
    appsSince: funnel.kind === "app" ? appsSince(data, app) : null,
  };
}
async function person(
  data: Gathered,
  id: string,
): Promise<CrmReport<"person"> | null> {
  const known = data.people.find(
    (p) => p.id === id || (p.telegram && "tg-" + p.telegram === id),
  );
  if (!known) return null;
  const former = [...data.facts.owners]
    .filter(([, owner]) => owner === known.account)
    .map(([account]) => account);
  const history = await personHistory(
    known.contact,
    known.account ? [known.account, ...former] : [],
  );
  // The journal keeps no openings of the materials the bot gave.
  const opened = data.facts.read
    .filter((r) => r.id === known.telegram)
    .map((r) => ({
      kind: "material.opened",
      at: r.first,
      source: r.source,
      lesson: null,
      course: null,
      material: true,
      skipped: 0,
    }));
  const steps = [...history, ...opened].sort((a, b) => +b.at - +a.at);
  const { courses, lessons } = await titles(
    history.flatMap((h) => (h.lesson ? [h.lesson] : [])),
  );
  return {
    person: publicPerson(known),
    history: steps.map((h) => ({
      kind:
        h.kind === "delivery.delivered" && h.material
          ? "material.delivered"
          : h.kind,
      at: h.at.toISOString(),
      source: h.source,
      title:
        (h.lesson && lessons.get(h.lesson)) ??
        (h.course && courses.get(h.course)) ??
        null,
      skipped: h.skipped,
    })),
  };
}
async function titles(ids: string[]) {
  const [courses, lessons] = await Promise.all([
    programmeTitles(),
    publishedMaterialTitles(ids),
  ]);
  return { courses, lessons: new Map(lessons.map((l) => [l.id, l.title])) };
}
async function learning(data: Gathered): Promise<CrmReport<"learning">> {
  const { visits, facts } = data;
  const names = await titles(visits.lessons.map((l) => l.id));
  const counted = new Map(visits.days.map((d) => [d.day, d.people]));
  const top = (
    rows: { id: string; people: number }[],
    known: Map<string, string>,
  ) =>
    rows
      .map((r) => ({
        ...r,
        title: known.get(r.id) ?? "Снято · " + r.id.slice(0, 8),
      }))
      .sort((a, b) => b.people - a.people || a.title.localeCompare(b.title));
  return {
    days: Array.from({ length: 14 }, (_, i) => {
      const from = moscowDay(facts.now, 13 - i);
      const name = moscowDate(from);
      return { day: name, people: counted.get(name) ?? 0 };
    }),
    week: visitors(data, 7 * day),
    month: visitors(data, 30 * day),
    courses: top(visits.courses, names.courses),
    lessons: top(visits.lessons, names.lessons).slice(0, 30),
  };
}
async function club(data: Gathered): Promise<CrmReport<"club">> {
  const { facts, people } = data;
  const places = people.filter((p) => p.club);
  const [enrollment, chats] = await Promise.all([
    clubEnrollment(),
    confirmedMembers(),
  ]);
  const agreements = [...data.agreements.values()];
  const confirmed = new Set(
    chats.map((account) => facts.owners.get(account) ?? account),
  );
  const declined = declinedCharges(data);
  const state = (...names: string[]) =>
    agreements.filter((s) => names.includes(s.state)).length;
  const byAccount = new Map(people.map((p) => [p.account, p]));
  return {
    ...clubSize(people),
    ending: places.filter((p) => p.ending).length,
    ...membership(facts.club, facts.now),
    chats: places.filter((p) => confirmed.has(p.account!)).length,
    waiting: enrollment!.waiting,
    enrollment: enrollment!.effective,
    subscriptions: {
      active: state("active"),
      cancelled: state("cancelled"),
      declined: declined.length,
    },
    cohorts: cohorts(facts.club, facts.now),
    declined: declined.flatMap((s) => {
      const known = byAccount.get(s.account);
      return known ? [{ person: publicPerson(known), amount: s.amount }] : [];
    }),
  };
}
async function sales(data: Gathered): Promise<CrmReport<"sales">> {
  const { facts, people } = data;
  const byAccount = new Map(people.map((p) => [p.account, p]));
  const first = await orderSources(activeClubAccounts);
  // Only what was known at the checkout counts. A funnel entered later did not bring the sale.
  const payments = data.payments.map((p) => ({
    ...p,
    buyer: byAccount.get(p.account),
    source: first.get(p.order) ?? null,
  }));
  const titles = new Map(facts.sources.map((s) => [s.source, s.title]));
  const sources = new Map<
    string | null,
    { buyers: Set<string>; amount: number }
  >();
  for (const p of payments) {
    if (p.refunded) continue;
    const row = sources.get(p.source) ?? { buyers: new Set(), amount: 0 };
    row.buyers.add(p.account);
    row.amount += p.amount;
    sources.set(p.source, row);
  }
  return {
    // Two calendar years: the page compares the year with the one before.
    months: revenue(payments, facts.now, 24),
    buyers: new Set([...sources.values()].flatMap((s) => [...s.buyers])).size,
    sources: [...sources]
      .map(([source, { buyers, amount }]) => ({
        source,
        title: source ? (titles.get(source) ?? source) : "Источник неизвестен",
        buyers: buyers.size,
        amount,
      }))
      .sort((a, b) => b.amount - a.amount),
    payments: payments.slice(0, 100).map((p) => ({
      order: p.order,
      person: p.buyer ? publicPerson(p.buyer) : null,
      title: p.title,
      amount: p.amount,
      at: p.at.toISOString(),
      refunded: p.refunded,
      renewal: p.renewal,
      source: p.source,
    })),
  };
}

/** The waitlist of the club with the names of its people. */
async function waitlist(
  { people, facts }: Gathered,
  {
    filter = "waiting",
    offset = 0,
  }: Extract<CrmCommand, { action: "waitlist" }>,
): Promise<CrmReport<"waitlist">> {
  const places = await waitlistPeople();
  const byAccount = new Map(people.map((p) => [p.account, p]));
  const byTelegram = new Map(people.map((p) => [p.telegram, p]));
  const rows = places.map(({ subject, stopped, ...place }) => {
    const telegram = subject.startsWith("bot:") ? subject.slice(4) : null;
    const known = telegram
      ? byTelegram.get(telegram)
      : byAccount.get(facts.owners.get(subject) ?? subject);
    return {
      ...place,
      person: known ? publicPerson(known) : null,
      reach: place.leftAt
        ? null
        : stopped
          ? ("left" as const)
          : known?.reach === "blocked"
            ? ("blocked" as const)
            : (telegram ?? known?.telegram)
              ? ("yes" as const)
              : ("no_telegram" as const),
    };
  });
  const received = (row: (typeof rows)[number]) =>
    row.messages.some((m) => m.state === "delivered");
  const matches = {
    waiting: (row) => !row.leftAt,
    reachable: (row) => row.reach === "yes",
    unreachable: (row) => !row.leftAt && row.reach !== "yes",
    received,
    unreceived: (row) => !row.leftAt && !received(row),
    bought: (row) => row.bought,
    left: (row) => !!row.leftAt && !row.bought,
  } satisfies Record<string, (row: (typeof rows)[number]) => boolean>;
  const found = rows.filter(matches[filter]);
  return {
    counts: Object.fromEntries(
      waitlistFilter.options.map((name) => [
        name,
        rows.filter(matches[name]).length,
      ]),
    ) as CrmReport<"waitlist">["counts"],
    found: found.length,
    offset,
    rows: found.slice(offset, offset + peoplePage),
  };
}

function context({ facts, people }: Gathered): CrmContext {
  return {
    menu: {
      bot: people.filter((p) => p.entered).length,
      funnels: facts.sources.length,
      accounts: people.filter((p) => p.account).length,
      members: clubSize(people).members,
    },
    titles: Object.fromEntries([
      ...facts.sources.map((s) => [s.source, s.title] as const),
      [noSource, "Без метки"] as const,
    ]),
  };
}
function read(
  data: Gathered & { people: Known[] },
  command: CrmCommand,
): Promise<object | null> | object | null {
  switch (command.action) {
    case "overview":
      return overview(data);
    case "bot":
      return {
        bot: botTotals(data.people, data.facts.now),
        growth: growthOf(data.people, data.facts.now),
        funnels: funnelRows(data.people, data.facts),
        appsSince: appsSince(data),
        undelivered: undelivered(data)
          .slice(0, 50)
          .map((d) => {
            const known = data.people.find((p) => p.telegram === d.id);
            return {
              person: known ? publicPerson(known) : null,
              kind: d.kind,
              state: d.state,
              at: d.at.toISOString(),
            };
          }),
      } satisfies CrmReport<"bot">;
    case "source":
      return source(data, command.source);
    case "people":
      return peopleList(data.people, command, data.facts.now);
    case "person":
      return person(data, command.id);
    case "learning":
      return learning(data);
    case "club":
      return club(data);
    case "sales":
      return sales(data);
    case "waitlist":
      return waitlist(data, command);
  }
}
/** Reports about people, for the author's CRM pages and agents. It changes nothing. */
export async function handleCrm(request: Request) {
  const author = await authorizeAuthor(request.headers);
  if (author instanceof Response) return author;
  if (request.method !== "POST") return error(405, "post_required");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "json_required");
  const command = crmCommand.safeParse(await readJson(request));
  if (!command.success) return error(400, "invalid_command");
  const data = await gather();
  const view = await read(data, command.data);
  return view
    ? Response.json({ ...view, ...context(data) })
    : error(404, "not_found");
}
