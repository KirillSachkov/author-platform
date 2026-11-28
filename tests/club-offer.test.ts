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
