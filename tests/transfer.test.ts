import { oldBotRedirect } from "../apps/telegram/update.js";
import { delivery, processUpdate } from "../apps/telegram/delivery.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  planTransferChange,
  previewTransferNotices,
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
  const verifiedWithoutLink = reconcileBuyers({ ...people, links: [] });
  assert.deepEqual(verifiedWithoutLink.unregistered, ["actor-1102"]);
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

await test("a newer revocation wins in either order and competing versions cannot grant access", () => {
  const previous = verified("free", "1102");
  const revoked = { ...previous, version: 2, state: "revoked" } as const;
  for (const links of [
    [previous, revoked],
    [revoked, previous],
  ]) {
    const subject = { ...people, links };
    const { buyers, review } = reconcileBuyers(subject);
    assert.deepEqual(review, []);
    assert.equal(buyers.find((r) => r.source === "free")?.telegram, null);
    assert.deepEqual(
      previewTransferNotices(subject, buyers, ["free"], "club_bot").groups
        .members,
      [],
    );
  }
  const conflict = reconcileBuyers({
    ...people,
    links: [previous, { ...revoked, version: 1 }],
  });
  assert.equal(conflict.review[0]?.reason, "duplicate-link");
  assert.ok(!conflict.buyers.some((r) => r.source === "free"));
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
    { original, cutover, rights, payments: [charge], subscriptions: [] },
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
      { original, cutover, rights, payments, subscriptions: [] },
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

await test("unexpected paid subscriptions and ambiguous bundle components need review", () => {
  const data = { original, cutover, rights: [sale], payments: [charge] };
  const buyers = reconcileBuyers(people).buyers;
  assert.throws(() => reconcileRights(data, buyers));
  const result = reconcileRights(
    { ...data, subscriptions: ["student", "free"] },
    buyers,
  );
  assert.deepEqual(result.review, [
    { source: "student", reason: "source-subscription" },
    { source: "free", reason: "source-subscription" },
  ]);
  assert.deepEqual(result.members, []);
  const duplicate = { ...sale, id: "duplicate" };
  assert.throws(() =>
    reconcileRights(
      { ...data, subscriptions: [], rights: [sale, duplicate] },
      buyers,
    ),
  );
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
  entitlements: {
    original,
    cutover,
    rights: [sale],
    payments: [charge],
    subscriptions: [],
  },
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
  for (const action of ["apply", "undo"]) {
    assert.equal(check({}, { action }), false);
    assert.equal(check({}, { action, confirmation: "a".repeat(64) }), true);
  }
  assert.equal(check({ token: "secret" }), false);
  assert.equal(check({ revision: 0 }), false);
  assert.equal(check({ revision: 2147483648 }), false);
  assert.equal(check({ revision: 2147483647 }), true);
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

await test("offer a preview by verified Telegram ID without subscribing or promising unverified progress", () => {
  const snapshot = {
    ...people,
    contacts: [
      ...people.contacts,
      { ...contact("1103"), delivery: "opted-out" as const },
      { ...contact("1104"), delivery: "unreachable" as const },
      { ...contact("1105"), bot: "2000002" },
      contact("1106"),
      { ...contact("1106"), identity: "other" },
    ],
  };
  const notices = previewTransferNotices(
    snapshot,
    reconcileBuyers(snapshot).buyers,
    ["student"],
    "studio_club_bot",
  );
  assert.deepEqual(notices.groups, {
    members: ["actor-1101"],
    others: ["actor-1102"],
    excluded: 5,
  });
  assert.match(notices.members, /бессрочн/i);
  assert.doesNotMatch(notices.others, /бессрочн/i);
  for (const copy of [notices.members, notices.others, notices.public]) {
    assert.match(copy, /https:\/\/t\.me\/studio_club_bot\?start=transfer/);
    assert.doesNotMatch(copy, /1101|прогресс сохран|TEST@/i);
  }
  assert.deepEqual(
    previewTransferNotices(people, [], [], "studio_club_bot").groups.others,
    ["actor-1102"],
  );
  assert.throws(() => previewTransferNotices(people, [], [], "evil.test/path"));
});

await test("old commands and buttons lead to a neutral new chat entry without repeating any old secret", async () => {
  const peer = { id: 4111, is_bot: false };
  const chat = { id: peer.id, type: "private" };
  const command = (text: string) => ({
    update_id: 100,
    message: { chat, from: peer, text },
  });
  const button = {
    update_id: 101,
    callback_query: {
      id: "old",
      from: peer,
      message: { chat },
      data: "approve:private",
    },
  };
  for (const raw of [command("/help"), command("/start private"), button]) {
    const reply = oldBotRedirect(raw, "studio_club_bot");
    assert.equal(reply?.chat_id, String(peer.id));
    assert.equal(
      reply?.reply_markup.inline_keyboard[0]?.[0]?.url,
      "https://t.me/studio_club_bot?start=transfer",
    );
    assert.doesNotMatch(JSON.stringify(reply), /private|approve|бессрочн/);
  }
  const msg = command("/start private");
  for (const raw of [
    command("hello"),
    { ...msg, message: { ...msg.message, chat: { ...chat, type: "group" } } },
    { ...msg, message: { ...msg.message, from: { ...peer, is_bot: true } } },
    { ...msg, message: { ...msg.message, chat: { ...chat, id: 7000 } } },
    { ...msg, message: { ...msg.message, forward_origin: {} } },
  ]) {
    assert.equal(oldBotRedirect(raw, "studio_club_bot"), null);
  }
  const saved = { ...process.env };
  const fetchBefore = globalThis.fetch;
  try {
    process.env.API_URL = "http://api.test";
    process.env.TELEGRAM_ACCOUNT_URL = "https://example.test/account";
    const welcome = {
      kind: "message",
      text: "Выбери «Войти через Telegram» и подтверди вход здесь.",
    };
    const ordinaryCalls: string[] = [];
    globalThis.fetch = (url) => {
      const address = url instanceof Request ? url.url : url.toString();
      ordinaryCalls.push(address);
      return Promise.resolve(
        Response.json(address.endsWith("/access") ? { active: true } : welcome),
      );
    };
    const ordinary = await processUpdate(command("/start"));
    assert.ok(ordinary && "reply" in ordinary);
    assert.deepEqual(ordinary.reply, { ...welcome, platform: true });
    assert.deepEqual(ordinaryCalls, [
      "http://api.test/api/v1/auth/internal/telegram",
    ]);
    for (const active of [true, false, null]) {
      const calls: unknown[] = [];
      globalThis.fetch = (url, init) => {
        calls.push([url, init?.body]);
        return Promise.resolve(
          active === null
            ? new Response("", { status: 503 })
            : Response.json({ active }),
        );
      };
      const response = await processUpdate(command("/start transfer"));
      assert.deepEqual(calls, [
        [
          new URL("http://api.test/api/v1/auth/internal/telegram/access"),
          JSON.stringify(String(peer.id)),
        ],
      ]);
      assert.ok(
        response && "reply" in response && response.reply.kind === "message",
      );
      assert.ok(response.chat);
      const body = delivery(response.chat, response.reply).body;
      assert.equal(typeof body, "string");
      assert.deepEqual(JSON.parse(body as string), {
        chat_id: String(peer.id),
        text: active
          ? "Доступ к платформе открыт."
          : "Войди на платформу через Telegram.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Открыть платформу",
                url: process.env.TELEGRAM_ACCOUNT_URL,
              },
            ],
          ],
        },
      });
    }
  } finally {
    globalThis.fetch = fetchBefore;
    process.env = saved;
  }
});

await test("the previous bot polls only private messages and callbacks, verifies the destination and acknowledges each update", async () => {
  const { redirectDestination, pollRedirects } =
    await import("../apps/telegram/redirect.js");
  const config = {
    bot_id: "1001",
    bot_username: "old_bot",
    destination_id: "1002",
    destination_username: "studio_club_bot",
  };
  assert.throws(() =>
    redirectDestination({ ...config, destination_id: "1001" }),
  );
  assert.throws(() =>
    redirectDestination({ ...config, destination_username: "OLD_bot" }),
  );
  assert.throws(() =>
    redirectDestination({
      ...config,
      destination_username: "user?start=other",
    }),
  );
  const name = redirectDestination(config);
  const methods: string[] = [];
  const replies: { method: string; body: string }[] = [];
  const from = { id: 1101, is_bot: false };
  const chat = { type: "private", id: 1101 };
  const offset = await pollRedirects(
    (method: string, body: string) => {
      methods.push(method);
      if (method === "getUpdates") {
        assert.deepEqual(JSON.parse(body), {
          offset: 2,
          timeout: 20,
          allowed_updates: ["message", "callback_query"],
        });
        return Promise.resolve([
          { update_id: 2, message: { from, chat, text: "/start f_source" } },
          {
            update_id: 3,
            message: { from, chat: { ...chat, type: "group" }, text: "/help" },
          },
          {
            update_id: 4,
            callback_query: {
              id: "ack",
              message: { chat },
              from,
              data: "secret",
            },
          },
        ]);
      }
      replies.push({ method, body });
      return Promise.resolve(true);
    },
    name,
    2,
  );
  for (const { method, body } of replies) {
    const payload = JSON.parse(body) as Record<string, unknown>;
    if (method === "sendMessage") {
      assert.equal(payload.chat_id, "1101");
      assert.doesNotMatch(body, /f_source|secret/);
    } else assert.equal(payload.callback_query_id, "ack");
  }
  assert.equal(offset, 5);
  assert.deepEqual(methods, [
    "getUpdates",
    "sendMessage",
    "sendMessage",
    "answerCallbackQuery",
  ]);
});
