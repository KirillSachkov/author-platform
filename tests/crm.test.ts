import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { cohorts, revenue } from "../apps/server/modules/crm/club.js";
import {
  botTotals,
  funnelRows,
  growthOf,
  joinPeople,
  peopleList,
  type Facts,
} from "../apps/server/modules/crm/people.js";
import { readLaunch } from "../apps/server/modules/funnels/app-launch.js";
import { senderOf } from "../apps/telegram/names.js";
import { crmCommand, crmViews, noSource } from "../packages/contracts/crm.js";
import { author, crmReply, noFacts, uuid } from "./crm.fixture.js";

// 01:30 in Moscow: the day there has begun, in UTC it has not.
const now = new Date("2026-03-09T22:30:00Z");
const at = (text: string) => new Date(text);
const source = (name: string, app: string | null = null) => ({
  source: name,
  title: name,
  kind: app ? ("app" as const) : ("publication" as const),
  app,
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
    sources: [source("tier", "/tier/"), source("guide")],
    entries: [
      entry("11", "guide", "2026-03-08T10:00:00Z"),
      entry("11", "tier", "2026-03-09T21:10:00Z", 3),
      entry("12", null, "2026-03-09T12:00:00Z"),
      entry("13", "tier", "2026-03-01T12:00:00Z"),
      entry("99", "tier", "2026-03-09T12:00:00Z"),
    ],
    contacts: [
      { id: "11", subscribed: at("2026-03-08T10:00:00Z"), left: null },
      { id: "13", subscribed: null, left: at("2026-03-02T10:00:00Z") },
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
    opens: [{ id: "11", app: "/tier/", first: at("2026-03-09T21:20:00Z") }],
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
      { account: uuid(101), amount: 1000, refunded: false },
      { account: uuid(100), amount: 500, refunded: true },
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
  assert.equal(anna.consent, "yes");
  const plain = people.find((p) => p.id === "tg-12")!;
  assert.equal(plain.name, null);
  assert.equal(plain.source, noSource);
  assert.equal(plain.consent, "undecided");
  assert.equal(people.find((p) => p.id === "tg-13")!.consent, "left");
});

await test("the bot's numbers follow the Moscow day and count a person once", () => {
  const people = joinPeople(facts());
  assert.deepEqual(botTotals(people, now), {
    people: 3,
    today: 0,
    yesterday: 1,
    consented: 1,
    undecided: 1,
    left: 1,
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
    club: 1,
  });
  assert.deepEqual([first!.first, first!.entries], [1, 4]);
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
    { month: "2026-02", amount: 50 },
    { month: "2026-03", amount: 700 },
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
