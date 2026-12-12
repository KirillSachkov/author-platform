import assert from "node:assert/strict";
import test from "node:test";
import { offerInput } from "../packages/contracts/commerce.js";

await test("club tariffs accept monthly membership and six or twelve prepaid months", () => {
  const validate = (months: number) =>
    offerInput.safeParse({
      title: "Клуб",
      amount: 60000,
      parts: [
        {
          kind: "club",
          id: "00000000-0000-4000-8000-000000000040",
          title: "Клуб",
          days: null,
          months,
        },
      ],
    }).success;
  assert.equal(validate(1), true);
  assert.equal(validate(6), true);
  assert.equal(validate(12), true);
  assert.equal(validate(3), false);
});

await test("each term can be prepaid or renewed with a bounded or continuous discount", () => {
  const valid = (
    months: number,
    recurring: boolean,
    periods: number | null,
    regularAmount = 80000,
  ) =>
    offerInput.safeParse({
      title: "Клуб",
      amount: 60000,
      parts: [
        {
          kind: "club",
          id: "00000000-0000-4000-8000-000000000040",
          title: "Клуб",
          days: null,
          months,
          recurring,
          discount: { regularAmount, periods },
        },
      ],
    }).success;
  for (const months of [1, 6, 12]) {
    assert.equal(valid(months, false, 1), true);
    for (const periods of [1, 2, null])
      assert.equal(valid(months, true, periods), true);
  }
  assert.equal(valid(6, true, 0), false);
  assert.equal(valid(1, true, 1, 60000), false);
  assert.equal(valid(1, false, null), false);
  assert.equal(valid(12, false, 2), false);
});
