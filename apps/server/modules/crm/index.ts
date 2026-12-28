import {
  crmCommand,
  noSource,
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
import { clubEnrollment, salesFacts } from "../commerce/index.js";
import { confirmedMembers } from "../community/index.js";
import { authorizeAuthor } from "../delegation/index.js";
import { funnelPeople } from "../funnels/index.js";
import { audience } from "../identity/index.js";
import { publishedMaterialTitles } from "../materials/index.js";
import { cohorts, revenue } from "./club.js";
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
  type Known,
} from "./people.js";

const day = 86_400_000;
const error = (status: number, error: string) =>
  Response.json({ error }, { status });

async function gather() {
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  // The author is known only after identity answers, the rest is read together.
  const identity = await audience();
  const [entries, funnels, read, visits, club, sales] = await Promise.all([
    botEntries(bot),
    funnelPeople(),
    publicationReaders(bot),
    siteVisits(identity.author),
    clubTerms(),
    salesFacts(),
  ]);
  const facts: Facts = {
    now: new Date(),
    ...identity,
    ...entries,
    ...funnels,
    sources: funnels.sources.map(({ source, stopped, content, app }) => ({
      source,
      title: content.title,
      app,
      stopped,
      kind: app
        ? "app"
        : "publicationId" in content.material
          ? "publication"
          : "text",
    })),
    read,
    views: visits.views,
    visited: visits.last,
    club: club.filter((c) => c.account !== identity.author),
    payments: sales.payments,
  };
  return { facts, people: joinPeople(facts), funnels, visits, sales };
}
type Gathered = Awaited<ReturnType<typeof gather>>;

const appsSince = ({ facts }: Gathered) =>
  facts.opens
    .map((o) => o.first)
    .sort((a, b) => +a - +b)[0]
    ?.toISOString() ?? null;

function charges({ facts, sales }: Gathered) {
  const owner = (account: string) => facts.owners.get(account) ?? account;
  // The newest agreement of an account decides. The rows arrive newest first.
  const current = new Map<string, (typeof sales.subscriptions)[number]>();
  for (const s of sales.subscriptions)
    if (!current.has(owner(s.account))) current.set(owner(s.account), s);
  return current;
}
/** A place that ends within a week and will not be renewed by itself. */
function endingPlaces(data: Gathered) {
  const renewed = charges(data);
  const limit = +data.facts.now + 7 * day;
  return data.people.filter(
    (p) =>
      p.club?.until &&
      Date.parse(p.club.until) < limit &&
      renewed.get(p.account!)?.state !== "active",
  );
}
const declinedCharges = (data: Gathered) =>
  [...charges(data)].filter(([, s]) => s.state === "declined");

function activeVisitors({ people, facts, visits }: Gathered, period: number) {
  return people.filter((p) => {
    const last = p.account && visits.last.get(p.account);
    return last && +last > +facts.now - period;
  }).length;
}

async function overview(data: Gathered): Promise<CrmReport<"overview">> {
  const { facts, people, funnels, sales } = data;
  const { now } = facts;
  const accounts = people.filter((p) => p.registered);
  const [previous, month] = revenue(sales.payments, now, 2);
  const bot = botTotals(people, now);
  const weekAgo = moscowDay(now, 6).toISOString();
  return {
    bot,
    accounts: {
      total: accounts.length,
      week: accounts.filter((p) => !p.imported && p.registered! >= weekAgo)
        .length,
      active: activeVisitors(data, 7 * day),
    },
    members: people.filter((p) => p.club).length,
    revenue: { month: month!.amount, previous: previous!.amount },
    enrollment: (await clubEnrollment())!.effective,
    growth: growthOf(people, now),
    steps: stepsOf(people),
    funnels: funnelRows(people, facts),
    attention: (
      [
        ["delivery_waiting", funnels.deliveries.waiting],
        ["charge_declined", declinedCharges(data).length],
        ["club_ending", endingPlaces(data).length],
        ["delivery_rejected", funnels.deliveries.rejected],
        ["delivery_unknown", funnels.deliveries.unknown],
        ["undecided", bot.undecided],
      ] as const
    ).flatMap(([kind, count]) => (count ? [{ kind, count }] : [])),
    appsSince: appsSince(data),
  };
}
function source(data: Gathered, name: string): CrmReport<"source"> | null {
  const { facts, people, funnels } = data;
  const funnel = funnelRows(people, facts).find((f) => f.source === name);
  if (!funnel) return null;
  const content = funnels.sources.find((s) => s.source === name)?.content;
  const step = content?.steps.find((s) => s.id === content.first);
  return {
    funnel,
    growth: growthOf(people, facts.now, name),
    message:
      content && step
        ? {
            text: step.text,
            button:
              "app" in content.material ? content.material.app.label : null,
          }
        : null,
    appsSince: funnel.kind === "app" ? appsSince(data) : null,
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
  const { courses, lessons } = await titles(
    history.flatMap((h) => (h.lesson ? [h.lesson] : [])),
  );
  return {
    person: publicPerson(known),
    history: history.map((h) => ({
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
      const name = new Date(+from + day / 8).toISOString().slice(0, 10);
      return { day: name, people: counted.get(name) ?? 0 };
    }),
    week: activeVisitors(data, 7 * day),
    month: activeVisitors(data, 30 * day),
    courses: top(visits.courses, names.courses),
    lessons: top(visits.lessons, names.lessons).slice(0, 30),
  };
}
async function club(data: Gathered): Promise<CrmReport<"club">> {
  const { facts, people } = data;
  const members = people.filter((p) => p.club);
  const [enrollment, chats] = await Promise.all([
    clubEnrollment(),
    confirmedMembers(),
  ]);
  const agreements = [...charges(data).values()];
  const state = (...names: string[]) =>
    agreements.filter((s) => names.includes(s.state)).length;
  const byAccount = new Map(people.map((p) => [p.account, p]));
  return {
    members: members.length,
    lifetime: members.filter((p) => !p.club!.until).length,
    ending: endingPlaces(data).length,
    chats: new Set(
      chats
        .map((account) => facts.owners.get(account) ?? account)
        .filter((account) => account !== facts.author),
    ).size,
    waiting: enrollment!.waiting,
    enrollment: enrollment!.effective,
    subscriptions: {
      active: state("active"),
      cancelled: state("cancelled"),
      declined: state("declined"),
    },
    cohorts: cohorts(facts.club, facts.now),
    declined: declinedCharges(data).flatMap(([account, s]) => {
      const known = byAccount.get(account);
      return known ? [{ person: publicPerson(known), amount: s.amount }] : [];
    }),
  };
}
async function sales(data: Gathered): Promise<CrmReport<"sales">> {
  const { facts, people } = data;
  const byAccount = new Map(people.map((p) => [p.account, p]));
  const first = await orderSources(activeClubAccounts);
  const payments = data.sales.payments.map((p) => {
    const buyer = byAccount.get(facts.owners.get(p.account) ?? p.account);
    const known = first.get(p.order) ?? buyer?.source ?? null;
    return { ...p, buyer, source: known === noSource ? null : known };
  });
  const titles = new Map(facts.sources.map((s) => [s.source, s.title]));
  const sources = new Map<
    string | null,
    { buyers: Set<string>; amount: number }
  >();
  for (const p of payments) {
    if (p.refunded) continue;
    const row = sources.get(p.source) ?? { buyers: new Set(), amount: 0 };
    row.buyers.add(facts.owners.get(p.account) ?? p.account);
    row.amount += p.amount;
    sources.set(p.source, row);
  }
  return {
    months: revenue(payments, facts.now),
    buyers: new Set([...sources.values()].flatMap((s) => [...s.buyers])).size,
    sources: [...sources]
      .map(([source, { buyers, amount }]) => ({
        source,
        title: source ? (titles.get(source) ?? source) : "Источник неизвестен",
        buyers: buyers.size,
        amount,
      }))
      .sort((a, b) => b.amount - a.amount),
    payments: payments.slice(0, 50).map((p) => ({
      order: p.order,
      person: p.buyer ? publicPerson(p.buyer) : null,
      title: p.title,
      amount: p.amount,
      at: p.at.toISOString(),
      refunded: p.refunded,
      source: p.source,
    })),
  };
}

function context({ facts, people }: Gathered): CrmContext {
  return {
    menu: {
      bot: people.filter((p) => p.entered).length,
      funnels: facts.sources.filter((s) => !s.stopped).length,
      accounts: people.filter((p) => p.account).length,
      members: people.filter((p) => p.club).length,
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
