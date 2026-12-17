import test from "node:test";
import assert from "node:assert/strict";
import {
  planTransferChange,
  reconcileBuyers,
  reconcileRights,
} from "../apps/server/modules/transfer/index.js";

const person = (id: string) =>
  ({ id, ref: "cabinet-" + id, state: "active" }) as const;
const origin = "https://login.example.test";
const contact = (id: string) =>
  ({
    identity: "actor-" + id,
    telegram: id,
    bot: "2000001",
    delivery: "allowed",
  }) as const;
const login = (account: string, telegram: string) => ({
  account,
  issuer: origin,
  subject: "subject-" + account,
  telegram,
});
const verified = (account: string, telegram: string) =>
  ({
    ref: person(account).ref,
    identity: contact(telegram).identity,
    version: 1,
    state: "verified",
  }) as const;
const people = {
  issuer: origin,
  oldBot: "2000001",
  newBot: "controlled",
  accounts: [person("student"), person("free")],
  logins: [
    login("student", "1101"),
    {
      account: "free",
      issuer: origin,
      subject: "s-free",
      email: "TEST@example.test",
    },
  ],
  links: [verified("student", "1101")],
  contacts: [contact("1101"), contact("1102")],
};

await test("reconcile different identity chains by Telegram ID, import free buyers and leave an unregistered contact out", () => {
  const result = reconcileBuyers(people);
  assert.deepEqual(result.buyers, [
    { source: "student", telegram: "1101", email: null },
    { source: "free", telegram: null, email: "test@example.test" },
  ]);
  assert.deepEqual(result.review, []);
  assert.deepEqual(result.unregistered, ["actor-1102"]);
});

await test("hold all sides of ambiguous evidence, blocked and service rows, and reconcile every missing join", () => {
  const source = {
    ...people,
    accounts: [
      ...people.accounts,
      person("sibling"),
      person("without-login"),
      { ...person("robot"), state: "service" },
      { ...person("suspended"), state: "blocked" },
    ],
    logins: [
      ...people.logins,
      login("sibling", "1101"),
      login("orphan", "1103"),
      login("robot", "1104"),
      login("suspended", "1105"),
    ],
    links: [...people.links, verified("unknown", "1102")],
  };
  const result = reconcileBuyers(source);
  assert.deepEqual(
    result.buyers.map((b) => b.source),
    ["free"],
  );
  assert.deepEqual(
    result.review.map((r) => [r.source, r.reason]).sort(),
    [
      ["student", "duplicate-telegram"],
      ["sibling", "duplicate-telegram"],
      ["without-login", "no-login"],
      ["robot", "service"],
      ["suspended", "blocked"],
      ["orphan", "orphan-login"],
      ["cabinet-unknown", "orphan-link"],
    ].sort(),
  );
});
await test("a current bot binding is checked independently of the login provider and both keys must be unambiguous", () => {
  for (const mismatch of [
    { links: [verified("student", "1102")] },
    {
      logins: [
        { ...login("student", "1101"), issuer: "https://other.example.test" },
      ],
    },
    { logins: [login("student", "1101"), login("student", "1102")] },
    { links: [verified("student", "1101"), verified("student", "1102")] },
    { links: [verified("student", "1103")] },
    { contacts: [{ ...contact("1101"), bot: "999999" }] },
    { contacts: [contact("1101"), { ...contact("1101"), telegram: "1102" }] },
    {
      accounts: [
        person("student"),
        { ...person("free"), ref: person("student").ref },
      ],
    },
    {
      logins: [
        login("student", "1101"),
        { ...login("free", "1102"), subject: "subject-student" },
      ],
    },
    {
      logins: [
        { ...login("student", "1101"), email: "a@example.test" },
        { ...login("free", "1102"), email: "A@example.test" },
      ],
    },
  ]) {
    const result = reconcileBuyers({ ...people, ...mismatch });
    assert.ok(result.review.some((r) => r.source === "student"));
    assert.ok(!result.buyers.some((r) => r.source === "student"));
  }
  const retired = reconcileBuyers({
    ...people,
    links: [{ ...verified("student", "1102"), state: "revoked" }],
  });
  assert.equal(retired.buyers[0]?.telegram, "1101");
  assert.throws(() => reconcileBuyers({ ...people, newBot: people.oldBot }));
  assert.throws(() =>
    reconcileBuyers({
      ...people,
      contacts: [{ ...contact("1102"), email: "unverified@example.test" }],
    }),
  );
});

const cutover = "2024-02-29T12:00:00.000Z";
const before = "2024-01-01T10:00:00.000Z";
const original = "source-course";
function grant(id: string, account = "student") {
  return {
    id,
    account,
    kind: "course",
    target: original,
    basis: "manual",
    startsAt: before,
    expiresAt: null,
    revokedAt: null,
  };
}
const charge = { id: "p1", account: "student", state: "paid" };
const sale = { ...grant("sale"), basis: "purchase", payment: charge.id };

await test("count a person once at the cutover while retaining the terms of independent entitlements", () => {
  const rights = [
    grant("gift"),
    sale,
    { ...grant("once"), basis: "activation" },
    { ...grant("migrated"), basis: "transfer" },
    { ...grant("other", "free"), target: "another" },
    { ...grant("attachment", "free"), target: original, kind: "material" },
    { ...grant("expired", "free"), expiresAt: cutover },
    { ...grant("revoked", "free"), revokedAt: cutover },
    { ...grant("later", "free"), startsAt: "2024-02-29T12:00:00.001Z" },
  ];
  const result = reconcileRights(
    { original, cutover, rights, payments: [charge] },
    reconcileBuyers(people).buyers,
  );
  assert.deepEqual(result.members, ["student"]);
  assert.deepEqual(
    result.active.map((row) => row.id),
    ["gift", "sale", "once", "migrated", "other", "attachment"],
  );
  assert.deepEqual(result.review, []);
});
await test("explain unmatched payments and entitlements, never turn a refund into a grant", () => {
  const checked = (rights: unknown[], payments: unknown[]) =>
    reconcileRights(
      { original, cutover, rights, payments },
      reconcileBuyers(people).buyers,
    );
  const refund = { ...charge, state: "refunded" };
  assert.deepEqual(
    checked([{ ...sale, revokedAt: before }], [refund]).members,
    [],
  );
  const mismatch = checked([sale], [refund]);
  assert.deepEqual(mismatch.members, []);
  assert.equal(mismatch.review[0]?.reason, "payment-mismatch");
  assert.deepEqual(checked([sale, grant("independent")], [refund]).members, [
    "student",
  ]);
  assert.equal(checked([], [charge]).review[0]?.reason, "missing-right");
  assert.deepEqual(checked([sale], []).members, []);
  assert.equal(
    checked([grant("other", "absent")], []).review[0]?.reason,
    "orphan-right",
  );
  assert.throws(() => checked([sale, sale], [charge]));
  assert.throws(() => checked([sale], [charge, charge]));
});

await test("repeat, delta and rollback change only unmodified rows owned by this import", () => {
  const stored = { stamp: "created", digest: "one" };
  assert.equal(planTransferChange(undefined, null, "one"), "add");
  assert.equal(planTransferChange(stored, "created", "one"), "same");
  assert.equal(planTransferChange(stored, "created", "two"), "replace");
  assert.equal(planTransferChange(stored, "created", undefined), "remove");
  // Keep learner edits, including deletion of a saved bookmark, across refresh and rollback.
  for (const current of [null, "student"]) {
    for (const next of ["one", "two", undefined]) {
      assert.equal(planTransferChange(stored, current, next), "preserve");
    }
  }
  assert.equal(planTransferChange(undefined, "independent", "one"), "preserve");
  assert.equal(planTransferChange(undefined, null, undefined), "same");
});

import { transferCommand } from "../packages/contracts/transfer.js";
const courseId = "c9173354-fe39-4a37-9f7d-e5a5bd22b191";
const lessonId = "7a02721e-a462-421b-9faa-d8cff454f6ba";
const groupId = "0f191368-42c5-462c-8716-530303577df7";
const destinations = {
  courses: [{ id: original, target: courseId, materials: ["light"] }],
  materials: [
    {
      id: "light",
      target: lessonId,
      slug: "morning-light",
      open: false,
      version: 1,
    },
  ],
  recordings: [],
  communities: [],
  club: [{ target: groupId, chat: "-1000100" }],
};
const snapshot = {
  schema: 1,
  series: "1841dbba-a33e-4411-bed1-c69d295ea15f",
  revision: 1,
  asOf: cutover,
  directory: people,
  entitlements: { original, cutover, rights: [sale], payments: [charge] },
  destinations,
  progress: [
    {
      kind: "read",
      account: "student",
      target: "light",
      at: before,
      completed: true,
    },
  ],
};
await test("a complete private snapshot has one mapping for each old path, no secret fields and a distinct write confirmation", () => {
  const check = (patch: object = {}, command: object = {}) =>
    transferCommand.safeParse({
      action: "preview",
      snapshot: { ...snapshot, ...patch },
      ...command,
    }).success;
  assert.equal(check(), true);
  for (const action of ["apply", "rollback"]) {
    assert.equal(check({}, { action }), false);
    assert.equal(check({}, { action, confirmation: "a".repeat(64) }), true);
  }
  assert.equal(check({ token: "secret" }), false);
  assert.equal(check({ revision: 0 }), false);
  assert.equal(check({ asOf: before }), false);
  assert.equal(
    check({ progress: [...snapshot.progress, ...snapshot.progress] }),
    false,
  );
  for (const slug of [
    "../private",
    "//host",
    "test?next=/",
    "a#b",
    "%2fother",
  ]) {
    assert.equal(
      check({
        destinations: {
          ...destinations,
          materials: [{ ...destinations.materials[0], slug }],
        },
      }),
      false,
    );
  }
  const another = {
    ...destinations.materials[0],
    id: "copy",
    target: courseId,
  };
  assert.equal(
    check({
      destinations: {
        ...destinations,
        materials: [...destinations.materials, another],
      },
    }),
    false,
  );
  assert.equal(check({ destinations: { ...destinations, club: [] } }), false);
});
