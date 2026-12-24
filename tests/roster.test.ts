import test from "node:test";
import assert from "node:assert/strict";
import { planRoster } from "../apps/server/modules/transfer/index.js";
import {
  rosterCommand,
  rosterWelcome,
  transferRoster,
} from "../packages/contracts/transfer-roster.js";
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
