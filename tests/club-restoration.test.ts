import assert from "node:assert/strict";
import test from "node:test";
import { expiredSubscription } from "../apps/server/modules/commerce/restoration.js";

const end = new Date("2026-03-27T23:59:59.000Z");
const base = {
  parent: "299fb295-f2a8-43b7-a40c-ac753a02f1d0",
  due: end,
  amount: 29800,
  regular: 44300,
  remaining: 2,
  months: 6 as const,
  parts: [
    {
      kind: "club" as const,
      id: "00000000-0000-4000-8000-000000000040" as const,
      title: "Клуб",
      days: null,
      months: 6 as const,
      recurring: true,
      discount: { regularAmount: 44300, periods: 4 },
    },
  ],
};
const at = (ms: number) => new Date(end.getTime() + ms);
await test("only the half-open 72 hours after a failed renewal can yield a fresh recovery price", () => {
  const later = 72 * 60 * 60 * 1000;
  assert.equal(expiredSubscription(base, at(-1)), null);
  assert.equal(
    expiredSubscription(base, at(0))?.until,
    at(later).toISOString(),
  );
  assert.ok(expiredSubscription(base, at(later - 1)));
  assert.equal(expiredSubscription(base, at(later)), null);
  assert.equal(expiredSubscription(base, at(later + 1)), null);
});
await test("a manual recovery keeps the unused part of a negotiated discount, never grants it a second time", () => {
  const current = expiredSubscription(base, end)!;
  assert.equal(
    current.parts[0]?.kind === "club" && current.parts[0]?.discount?.periods,
    2,
  );
  assert.equal(base.parts[0]?.discount.periods, 4);
  for (const remaining of [1, null]) {
    const item = expiredSubscription({ ...base, remaining }, end)!.parts[0];
    assert.ok(item?.kind === "club" && item.recurring);
    assert.deepEqual(item.discount, {
      regularAmount: 44300,
      periods: remaining,
    });
  }
  const regular = expiredSubscription(
    { ...base, amount: 44300, remaining: 0 },
    end,
  )!.parts[0];
  assert.ok(regular?.kind === "club" && regular.recurring && !regular.discount);
  assert.equal(expiredSubscription({ ...base, months: 1 }, end), null);
});
