import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  cohorts,
  membership,
  splitTerms,
  revenue,
} from "../apps/server/modules/crm/club.js";
import {
  botTotals,
  funnelRows,
  growthOf,
  joinPeople,
  peopleList,
  sourceTitles,
  type Facts,
} from "../apps/server/modules/crm/people.js";
import { readLaunch } from "../apps/server/modules/funnels/app-launch.js";
import { blockOf, isBlock, senderOf } from "../apps/telegram/names.js";
import { crmCommand, crmViews, noSource } from "../packages/contracts/crm.js";
import { author, crmReply, noFacts, uuid } from "./crm.fixture.js";

// 01:30 in Moscow: the day there has begun, in UTC it has not.
const now = new Date("2026-03-09T22:30:00Z");
const at = (text: string) => new Date(text);
const source = (name: string, kind: "app" | "publication" | "text") => ({
  source: name,
  title: name,
  kind,
  app: kind === "app" ? "/tier/" : null,
  stopped: false,
});
const entry = (
  person: string,
  name: string | null,
  first: string,
  entries = 1,
) => ({
  person,
  contact: uuid(Number(person)),
  source: name,
  first: at(first),
  last: at(first),
  entries,
});
function facts(): Facts {
  return {
    ...noFacts(now),
    sources: [source("tier", "app"), source("guide", "text")],
    entries: [
      entry("11", "guide", "2026-03-08T10:00:00Z"),
      entry("11", "tier", "2026-03-09T21:10:00Z", 3),
      entry("12", null, "2026-03-09T12:00:00Z"),
      entry("13", "tier", "2026-03-01T12:00:00Z"),
      entry("99", "tier", "2026-03-09T12:00:00Z"),
    ],
    contacts: [
      { id: "11", reach: "yes" },
      { id: "13", reach: "left" },
    ],
    profiles: [
      {
        id: "11",
        firstName: "Анна",
        lastName: "Тестова",
        username: "Sample_A",
      },
      { id: "12", firstName: null, lastName: null, username: null },
    ],
    received: [
      { id: "11", source: "tier" },
      { id: "13", source: "tier" },
    ],
    opens: [
      {
        id: "11",
        app: "/tier/",
        source: "tier",
        first: at("2026-03-09T21:20:00Z"),
      },
    ],
    accounts: [
      {
        id: uuid(100),
        email: "reader@example.test",
        telegram: "11",
        registered: at("2026-03-05T10:00:00Z"),
        imported: false,
      },
      {
        id: author,
        email: "author@example.test",
        telegram: "99",
        registered: at("2026-01-01T10:00:00Z"),
        imported: false,
      },
    ],
    // The purchases of an account joined to another one belong to its owner.
    owners: new Map([[uuid(101), uuid(100)]]),
    payments: [
      { account: uuid(101), amount: 1000, refunded: false, club: true },
      { account: uuid(100), amount: 500, refunded: true, club: true },
    ],
    club: [
      {
        account: uuid(101),
        since: at("2026-03-06T10:00:00Z"),
        until: null,
        active: true,
      },
    ],
  };
}

await test("a person of the bot and an account of the site are one row", () => {
  const people = joinPeople(facts());
  assert.deepEqual(
    people.map((p) => p.id).sort(),
    [uuid(100), "tg-12", "tg-13"].sort(),
    "the author is not the audience",
  );
  const anna = people.find((p) => p.id === uuid(100))!;
  assert.equal(anna.name, "Анна Тестова");
  assert.equal(anna.username, "Sample_A");
  assert.equal(anna.source, "guide", "the first entry stays the source");
  assert.deepEqual(anna.sources, ["guide", "tier"]);
  assert.equal(anna.stage, "club");
  assert.equal(anna.paid, 1000);
  assert.equal(anna.reach, "yes");
  const plain = people.find((p) => p.id === "tg-12")!;
  assert.equal(plain.name, null);
  assert.equal(plain.source, noSource);
  assert.equal(plain.reach, "yes");
  assert.equal(people.find((p) => p.id === "tg-13")!.reach, "left");
});

await test("the bot's numbers follow the Moscow day and count a person once", () => {
  const people = joinPeople(facts());
  assert.deepEqual(botTotals(people, now), {
    people: 3,
    today: 0,
    yesterday: 1,
    reachable: 2,
    left: 1,
    blocked: 0,
    full: 0,
  });
  // The second funnel of a person is new for that funnel on its own day.
  const tier = growthOf(people, now, "tier").days;
  assert.equal(tier.at(-1)!.sources.tier, 1);
  assert.equal(growthOf(people, now).days.at(-1)!.sources.tier, undefined);
  const [first] = funnelRows(people, facts());
  assert.equal(first!.source, "tier");
  assert.deepEqual(first!.steps, {
    started: 2,
    received: 2,
    opened: 1,
    account: 1,
    bought: 1,
  });
  assert.deepEqual([first!.first, first!.entries], [1, 4]);
  // What cannot be measured is not reported as nobody.
  const opened = (rows: ReturnType<typeof funnelRows>) =>
    Object.fromEntries(rows.map((f) => [f.source, f.steps.opened]));
  assert.deepEqual(opened(funnelRows(people, facts())), {
    tier: 1,
    guide: null,
    [noSource]: null,
  });
  const before = {
    ...facts(),
    opens: facts().opens.map((o) => ({ ...o, app: "/other/" })),
  };
  assert.equal(opened(funnelRows(joinPeople(before), before)).tier, null);
});

await test("links of one chain are told apart, the first used keeps the title", () => {
  const titles = sourceTitles(
    ["models", "models_share", "video"].map((source) => ({
      source,
      title: "Тир-лист",
    })),
    [
      { source: "models_share", first: at("2026-03-02T10:00:00Z") },
      { source: "models_share", first: at("2026-03-03T10:00:00Z") },
      { source: "video", first: at("2026-03-01T10:00:00Z") },
    ],
  );
  assert.deepEqual(Object.fromEntries(titles), {
    video: "Тир-лист",
    models_share: "Тир-лист · models_share",
    models: "Команда /models",
  });
});

await test("an opening belongs to the funnel it came from", () => {
  const known = facts();
  known.sources.push(source("reels", "app"));
  known.entries.push(entry("11", "reels", "2026-03-09T21:40:00Z"));
  const people = joinPeople(known);
  const openers = (name: string) => {
    const row = funnelRows(people, known).find((f) => f.source === name)!;
    const list = peopleList(
      people,
      { action: "people", audience: "bot", source: name, filter: "opened" },
      now,
    );
    assert.equal(list.found, row.steps.opened, "the list agrees with the step");
    return list.found;
  };
  assert.equal(openers("tier"), 1);
  assert.equal(openers("reels"), 0);
});

await test("a place without a renewal is shown before it ends", () => {
  const places = (renewing: string[]) => {
    const people = joinPeople({
      ...facts(),
      renewing: new Set(renewing),
      club: [
        {
          account: uuid(100),
          since: at("2026-02-12T10:00:00Z"),
          until: at("2026-03-12T10:00:00Z"),
          active: true,
        },
      ],
    });
    return peopleList(
      people,
      { action: "people", audience: "club", filter: "ending" },
      now,
    ).found;
  };
  assert.equal(places([]), 1);
  assert.equal(places([uuid(100)]), 0);
});

await test("the list finds a person by name, username and email within its audience", () => {
  const people = joinPeople(facts());
  const found = (query: string, audience: "bot" | "site" | "club" = "bot") =>
    peopleList(people, { action: "people", audience, query }, now).rows.map(
      (p) => p.id,
    );
  for (const query of ["тестова АННА", "@sample_a", "reader@example", "11"])
    assert.deepEqual(found(query), [uuid(100)], query);
  assert.deepEqual(found("нет такого"), []);
  assert.deepEqual(found("", "site"), [uuid(100)]);
  const tier = peopleList(
    people,
    { action: "people", audience: "bot", source: "tier", filter: "left" },
    now,
  );
  assert.deepEqual([tier.total, tier.found], [2, 1]);
  assert.equal(tier.counts.opened, 1);
});

await test("full access is told apart from a purchase and stays out of the funnel", () => {
  const known = facts();
  const [place] = known.club;
  const people = joinPeople({
    ...known,
    club: [],
    full: [place!],
    payments: [],
  });
  const anna = people.find((p) => p.id === uuid(100))!;
  assert.equal(anna.stage, "full");
  assert.equal(anna.club!.paid, false);
  const tier = funnelRows(people, known).find((f) => f.source === "tier");
  assert.deepEqual(
    [tier!.full, tier!.steps.started, tier!.first, tier!.entries],
    [1, 1, 1, 1],
  );
  assert.deepEqual([tier!.steps.account, tier!.steps.bought], [0, 0]);
  const listed = peopleList(
    people,
    { action: "people", audience: "bot", source: "tier" },
    now,
  );
  assert.deepEqual(
    [tier!.reachable, tier!.left],
    [listed.counts.reachable, listed.counts.left],
  );
  assert.equal(tier!.reachable + tier!.left, tier!.steps.started);
  assert.deepEqual([listed.total, listed.counts.full], [1, 0]);
  assert.equal(botTotals(people, now).people, 3, "the bot still has them");
  const { counts, total } = peopleList(
    people,
    { action: "people", audience: "club" },
    now,
  );
  assert.deepEqual([total, counts.subscriber, counts.full], [1, 0, 1]);
});

const right = (
  account: string,
  purchase: string,
  until: string | null,
  active = true,
  since = "2026-03-01T10:00:00Z",
) => ({
  account,
  purchase,
  since: at(since),
  until: until ? at(until) : null,
  active,
});
const sales = (orders: Record<string, boolean>) =>
  new Map(Object.entries(orders).map(([id, kept]) => [id, { kept }]));
await test("only a paid order makes a subscriber", () => {
  const { club, full } = splitTerms(
    [
      right("moved", "transfer", null),
      right("payer", "order-1", "2026-04-01T10:00:00Z"),
      right("payer", "gift", "2026-04-08T10:00:00Z"),
      // The subscription has ended, the place the author gave has not.
      right("former", "order-2", "2026-03-05T10:00:00Z", false),
      right("former", "given", null),
    ],
    sales({ "order-1": true, "order-2": true }),
  );
  assert.deepEqual(
    club.map((t) => [t.account, t.active, t.until?.toISOString()]),
    [
      ["payer", true, "2026-04-08T10:00:00.000Z"],
      ["former", false, "2026-03-05T10:00:00.000Z"],
    ],
  );
  assert.deepEqual(
    full.map((t) => t.account),
    ["moved", "former"],
  );
});

await test("gifted days continue the subscription they follow", () => {
  const ended = "2026-03-05T10:00:00Z";
  const split = (gift: ReturnType<typeof right>, kept = true) => {
    const { club, full } = splitTerms(
      [gift, right("payer", "order", ended, false)],
      sales({ order: kept }),
    );
    return [
      club.map((t) => [t.active, t.until?.toISOString().slice(0, 10)]),
      full.length,
    ];
  };
  const days = (since: string, active = true) =>
    right("payer", "gift", "2026-03-20T10:00:00Z", active, since);
  assert.deepEqual(split(days("2026-03-04T10:00:00Z")), [
    [[true, "2026-03-20"]],
    0,
  ]);
  assert.deepEqual(
    split(days("2026-03-04T10:00:00Z", false)),
    [[[false, "2026-03-20"]], 0],
    "the loss comes when the gift ends",
  );
  const apart = [[[false, "2026-03-05"]], 1];
  assert.deepEqual(split(days("2026-03-07T10:00:00Z")), apart, "after a gap");
  assert.deepEqual(split(days("2026-03-04T10:00:00Z"), false), apart, "refund");
  assert.deepEqual(split(right("payer", "given", null)), apart, "for life");
  // A place for life beside a running subscription does not make the subscription endless.
  const { club, full } = splitTerms(
    [
      right("payer", "order", "2026-04-01T10:00:00Z"),
      right("payer", "given", null),
    ],
    sales({ order: true }),
  );
  assert.equal(club[0]!.until?.toISOString(), "2026-04-01T10:00:00.000Z");
  assert.equal(full.length, 0);
});

await test("a sale stays in the funnel after the author gives the buyer full access", () => {
  const known = facts();
  const [place] = known.club;
  const people = joinPeople({ ...known, club: [], full: [place!] });
  assert.equal(people.find((p) => p.id === uuid(100))!.stage, "full");
  const tier = funnelRows(people, known).find((f) => f.source === "tier")!;
  assert.deepEqual([tier.full, tier.steps.bought], [0, 1]);
  assert.equal(botTotals(people, now).full, 0);
});

await test("the month counts those who came, left and stayed", () => {
  const term = (since: string, until: string | null, active = !until) => ({
    account: since,
    since: at(since),
    until: until ? at(until) : null,
    active,
  });
  const change = membership(
    [
      term("2026-01-10T10:00:00Z", null),
      term("2026-01-11T10:00:00Z", "2026-02-20T10:00:00Z"),
      term("2026-01-12T10:00:00Z", "2026-03-05T10:00:00Z"),
      term("2026-03-02T10:00:00Z", "2026-04-02T10:00:00Z", true),
      // Returned on the day of the purchase.
      term("2026-03-03T10:00:00Z", "2026-03-03T11:00:00Z"),
    ],
    now,
  );
  assert.deepEqual(change, {
    joined: 2,
    gone: 2,
    retained: { month: "2026-02", before: 3, kept: 2 },
  });
});

await test("a month keeps those whose place outlived its end", () => {
  const [march, january] = cohorts(
    [
      {
        account: "a",
        since: at("2026-01-10T10:00:00Z"),
        until: at("2026-02-10T10:00:00Z"),
        active: false,
      },
      {
        account: "b",
        since: at("2026-01-20T10:00:00Z"),
        until: null,
        active: true,
      },
      {
        account: "c",
        since: at("2026-03-01T10:00:00Z"),
        until: at("2026-04-01T10:00:00Z"),
        active: true,
      },
    ],
    now,
  );
  assert.deepEqual(march, { month: "2026-03", buyers: 1, kept: [1] });
  assert.deepEqual(january, { month: "2026-01", buyers: 2, kept: [2, 1, 1] });
});

await test("revenue leaves refunds out and follows the Moscow month", () => {
  const months = revenue(
    [
      // The first of March in Moscow.
      { at: at("2026-02-28T21:30:00Z"), amount: 700, refunded: false },
      { at: at("2026-03-02T10:00:00Z"), amount: 300, refunded: true },
      { at: at("2026-02-10T10:00:00Z"), amount: 50, refunded: false },
    ],
    now,
    2,
  );
  assert.deepEqual(months, [
    { month: "2026-02", amount: 50, payments: 1, returned: 0 },
    { month: "2026-03", amount: 700, payments: 2, returned: 1 },
  ]);
});

await test("the invented audience of the page tests keeps the contract", () => {
  for (const command of [
    { action: "overview" },
    { action: "bot" },
    { action: "source", source: "tier" },
    { action: "people", audience: "bot" },
    { action: "person", id: uuid(100) },
    { action: "learning" },
    { action: "club" },
    { action: "sales" },
  ]) {
    const { action } = crmCommand.parse(command);
    crmViews[action].parse(crmReply(command, now));
  }
});

// The stand's half of the key pair. It opens nothing: only the controlled bot trusts it.
const controlled = createPrivateKey({
  key: Buffer.from(
    "302e020100300506032b6570042204201300e76b69191f4f10821df3f1daf9ad5738dd0a91a6fb43a0b960eeac188c35",
    "hex",
  ),
  format: "der",
  type: "pkcs8",
});
function launch(bot = "controlled", key = controlled, age = 60) {
  const fields = {
    auth_date: String(Math.floor(now.getTime() / 1000) - age),
    query_id: "sample",
    user: JSON.stringify({ id: 11, first_name: "Анна", username: "sample_a" }),
  };
  const text = [
    bot + ":WebAppData",
    ...Object.entries(fields).map(([k, v]) => `${k}=${v}`),
  ].join("\n");
  return new URLSearchParams({
    ...fields,
    hash: "0".repeat(64),
    signature: sign(null, Buffer.from(text), key).toString("base64url"),
  });
}
await test("only a fresh launch signed for this bot names a person", () => {
  const read = (data: URLSearchParams, bot = "controlled") =>
    readLaunch(bot, data.toString(), now.getTime());
  assert.deepEqual(read(launch()), {
    id: "11",
    name: { firstName: "Анна", lastName: null, username: "sample_a" },
  });
  const forged = launch();
  forged.set("user", JSON.stringify({ id: 12, first_name: "Другой" }));
  assert.equal(read(forged), null, "changed person");
  assert.equal(read(launch("1234")), null, "another bot");
  assert.equal(read(launch("1234"), "1234"), null, "stand key at a real bot");
  const { privateKey } = generateKeyPairSync("ed25519");
  assert.equal(read(launch("controlled", privateKey)), null, "another key");
  assert.equal(read(launch("controlled", controlled, 90_000)), null, "stale");
  assert.equal(read(launch("controlled", controlled, -900)), null, "future");
  assert.equal(read(new URLSearchParams("user=%7B%7D")), null, "unsigned");
});

await test("the bot takes a name from a private message or a button only", () => {
  const from = { id: 11, first_name: " Анна\u0000 ", username: "sample_a" };
  const named = {
    id: "11",
    name: { firstName: "Анна", lastName: null, username: "sample_a" },
  };
  assert.deepEqual(
    senderOf({ message: { chat: { type: "private" }, from } }),
    named,
  );
  assert.deepEqual(senderOf({ callback_query: { from } }), named);
  assert.equal(senderOf({ message: { chat: { type: "group" }, from } }), null);
  assert.equal(senderOf({ my_chat_member: { from } }), null);
});

await test("a block of the private chat is told apart from a group and a return", () => {
  const change = (type: string, status: string) =>
    blockOf({
      my_chat_member: { chat: { id: 11, type }, new_chat_member: { status } },
    });
  assert.deepEqual(change("private", "kicked"), { id: "11", blocked: true });
  assert.deepEqual(change("private", "member"), { id: "11", blocked: false });
  assert.equal(change("supergroup", "kicked"), null);
  assert.equal(blockOf({ message: { chat: { type: "private" } } }), null);
});

await test("only a closed chat counts as a block", () => {
  const refusal = (method: string, error_code: number, description: string) =>
    isBlock(method, { error_code, description });
  const closed = "Forbidden: bot was blocked by the user";
  assert.equal(refusal("sendMessage", 403, closed), true);
  assert.equal(
    refusal("sendPhoto", 403, "Forbidden: user is deactivated"),
    true,
  );
  assert.equal(
    refusal(
      "sendMessage",
      403,
      "Forbidden: bot can't initiate conversation with a user",
    ),
    false,
  );
  assert.equal(
    refusal("sendMessage", 400, "Bad Request: chat not found"),
    false,
  );
  assert.equal(refusal("getChat", 403, closed), false);
});
