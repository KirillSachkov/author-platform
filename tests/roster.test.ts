import test from "node:test";
import assert from "node:assert/strict";
import {
  planRoster,
  snapshotRefusals,
} from "../apps/server/modules/transfer/index.js";
import {
  rosterCommand,
  rosterWelcome,
  transferRoster,
} from "../packages/contracts/transfer-roster.js";
import { transferSnapshot } from "../packages/contracts/transfer.js";
import { privateHash } from "../apps/server/modules/transfer/snapshot.js";
import { processUpdate } from "../apps/telegram/delivery.js";

const roster = {
  schema: 1,
  revision: 1,
  cutover: "2026-01-10T12:00:00.000Z",
  groups: [
    {
      kind: "community",
      chat: "-1003802",
      members: ["11", "12", "13", "14", "15"],
    },
    { kind: "course", chat: "-1003900", members: ["12", "14", "16"] },
  ],
  monthly: ["13", "14"],
  refused: [{ telegram: "15", reason: "refund" }],
} as const;

await test("both groups are eligible, monthly payers and refunds are not", () => {
  const plan = new Map(
    planRoster(transferRoster.parse(roster)).map((e) => [
      e.telegram,
      e.reason ?? e.state,
    ]),
  );
  assert.deepEqual(Object.fromEntries(plan), {
    11: "eligible",
    12: "eligible",
    13: "monthly",
    14: "monthly-in-course",
    15: "refund",
    16: "eligible",
  });
});

await test("a list of monthly payers is mandatory", () => {
  assert.equal(
    transferRoster.safeParse({ ...roster, monthly: undefined }).success,
    false,
  );
  assert.equal(
    rosterCommand.safeParse({ action: "apply", roster }).success,
    false,
  );
});

await test("a funnel link announces the place only when it opens", async (t) => {
  const { API_URL, TELEGRAM_INTERNAL_SECRET } = process.env;
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    process.env.API_URL = API_URL;
    process.env.TELEGRAM_INTERNAL_SECRET = TELEGRAM_INTERNAL_SECRET;
    if (API_URL === undefined) delete process.env.API_URL;
    if (TELEGRAM_INTERNAL_SECRET === undefined)
      delete process.env.TELEGRAM_INTERNAL_SECRET;
  });
  process.env.API_URL = "http://api.test";
  process.env.TELEGRAM_INTERNAL_SECRET = "synthetic";
  const from = { id: 11, is_bot: false };
  const update = {
    update_id: 1,
    message: {
      chat: { id: 11, type: "private" },
      from,
      text: "/start f_video",
    },
  };
  for (const place of ["granted", "open", null, "unavailable"]) {
    globalThis.fetch = (input) =>
      Promise.resolve(
        !(input as URL).pathname.endsWith("/access")
          ? Response.json({})
          : place === "unavailable"
            ? new Response("", { status: 503 })
            : Response.json({ active: place !== null, place }),
      );
    const result = await processUpdate(update);
    assert.ok(result);
    if (place === "granted") {
      assert.ok("reply" in result && result.reply.kind === "message");
      assert.equal(result.reply.text, rosterWelcome);
    } else assert.deepEqual(result, { queued: true });
  }
});

await test("the snapshot names refunds, revocations and blocks, a valid right outweighs a refund", () => {
  const cutover = "2026-01-10T12:00:00.000Z";
  const right = (
    account: string,
    payment?: string,
    revokedAt: string | null = null,
  ) => ({
    id: account + (payment ?? "hand"),
    account,
    kind: "course" as const,
    target: "legacy",
    basis: payment ? ("purchase" as const) : ("manual" as const),
    ...(payment ? { payment } : {}),
    startsAt: "2025-01-10T12:00:00.000Z",
    expiresAt: null,
    revokedAt,
  });
  const names = ["21", "22", "23", "24", "25", "26", "27"];
  const refusals = snapshotRefusals({
    directory: {
      issuer: "https://login.example.test",
      oldBot: "1",
      newBot: "2",
      accounts: names.map((id) => ({
        id,
        ref: "r-" + id,
        state: id === "23" ? ("blocked" as const) : ("active" as const),
      })),
      // 22 is known only through the previous bot.
      logins: names
        .filter((id) => id !== "22")
        .map((id) => ({
          account: id,
          issuer: "https://login.example.test",
          subject: id,
          telegram: id,
        })),
      links: [
        { ref: "r-22", identity: "i", version: 1, state: "verified" },
        // This contact left the revoked cabinet before the move.
        { ref: "r-22", identity: "gone", version: 1, state: "verified" },
        { ref: "r-22", identity: "gone", version: 2, state: "revoked" },
      ],
      contacts: [
        { identity: "gone", bot: "1", telegram: "28", delivery: "allowed" },
        { identity: "i", bot: "1", telegram: "22", delivery: "allowed" },
      ],
    },
    entitlements: {
      original: "legacy",
      cutover,
      subscriptions: [],
      payments: [
        { id: "p21", account: "21", state: "refunded" },
        { id: "p24", account: "24", state: "refunded" },
        { id: "p26", account: "26", state: "refunded" },
        { id: "p27", account: "27", state: "refunded" },
      ],
      rights: [
        right("21", "p21", cutover),
        right("22", undefined, cutover),
        right("24", "p24", cutover),
        right("24"),
        // Another course was refunded. The payment of 26 has no right at all.
        { ...right("27", "p27", cutover), target: "other" },
      ],
    },
  });
  assert.deepEqual(Object.fromEntries(refusals), {
    21: "refund",
    22: "revoked",
    23: "blocked",
    26: "refund",
  });
});

await test("the snapshot of the finished transfer is still recognised by its stored digest", () => {
  const digest =
    "a85c857f141ede52c20a7f776a361827256bdf5a47715841e4144595ec37c3c7";
  assert.equal(
    privateHash("seed", ["series", { b: [{ z: 1, a: null }], a: "Клуб" }]),
    digest,
  );
  assert.equal(
    privateHash("seed", ["series", { a: "Клуб", b: [{ a: null, z: 1 }] }]),
    digest,
  );
});

await test("a snapshot next to the list has no secret fields and one address for each former lesson", () => {
  const at = "2026-01-10T12:00:00.000Z";
  const material = (id: string, target: string, slug = id) => ({
    id,
    target,
    slug,
    open: false,
    version: 1,
  });
  const light = material("light", "7a02721e-a462-421b-9faa-d8cff454f6ba");
  const snapshot = {
    schema: 1,
    series: "1841dbba-a33e-4411-bed1-c69d295ea15f",
    revision: 1,
    asOf: at,
    directory: {
      issuer: "https://login.example.test",
      oldBot: "2000001",
      newBot: "controlled",
      accounts: [],
      logins: [],
      links: [],
      contacts: [],
    },
    entitlements: {
      original: "legacy",
      cutover: at,
      rights: [],
      payments: [],
      subscriptions: [],
    },
    destinations: {
      courses: [],
      materials: [light],
      recordings: [],
      communities: [],
      club: [
        { target: "0f191368-42c5-462c-8716-530303577df7", chat: "-1000100" },
      ],
    },
    progress: [],
  };
  const accepts = (patch: object) =>
    transferSnapshot.safeParse({ ...snapshot, ...patch }).success;
  const materials = (...rows: object[]) =>
    accepts({ destinations: { ...snapshot.destinations, materials: rows } });
  assert.equal(accepts({}), true);
  assert.equal(accepts({ token: "secret" }), false);
  assert.equal(accepts({ asOf: "2026-01-01T12:00:00.000Z" }), false);
  for (const slug of ["../private", "//host", "test?next=/", "a#b", "%2fother"])
    assert.equal(materials({ ...light, slug }), false);
  const copy = material("copy", "c9173354-fe39-4a37-9f7d-e5a5bd22b191");
  assert.equal(materials(light, copy), true);
  assert.equal(materials(light, { ...copy, slug: light.slug }), false);
});
