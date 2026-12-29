import assert from "node:assert/strict";
import test from "node:test";
import {
  clubPlansFor,
  clubPlansKnown,
  clubSales,
  offerInput,
  recurringClub,
  tariffCommand,
} from "../packages/contracts/commerce.js";

await test("the club is sold for a month, three, six or twelve months and for no other number", () => {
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
  assert.equal(validate(3), true);
  assert.equal(validate(6), true);
  assert.equal(validate(12), true);
  for (const wrong of [0, 2, 4, 9, 13, 3.5])
    assert.equal(validate(wrong), false, String(wrong));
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
  for (const months of [1, 3, 6, 12]) {
    assert.equal(valid(months, false, 1), true);
    for (const periods of [1, 2, null])
      assert.equal(valid(months, true, periods), true);
  }
  assert.equal(valid(6, true, 0), false);
  assert.equal(valid(1, true, 1, 60000), false);
  assert.equal(valid(1, false, null), false);
  assert.equal(valid(12, false, 2), false);
});

await test("lifetime is an explicit one-time tariff without a default price or subscription", () => {
  const part = {
    kind: "club",
    id: "00000000-0000-4000-8000-000000000040",
    title: "Клуб",
    days: null,
    months: null,
  };
  const command = {
    id: "e5613604-ba7a-4b79-93da-74542a0504ea",
    months: null,
    recurring: false,
    notify: false,
    amount: 60000,
  };
  const offer = (changes: object) =>
    offerInput.safeParse({
      title: part.title,
      amount: command.amount,
      parts: [{ ...part, ...changes }],
    });
  const lifetime = offer({ recurring: false });
  assert.ok(lifetime.success);
  assert.equal(recurringClub(lifetime.data.parts), false);
  assert.equal(offer({ recurring: true }).success, false);
  assert.equal(offer({ months: undefined }).success, false);
  assert.equal(
    offer({ discount: { regularAmount: 70000, periods: 2 } }).success,
    false,
  );
  assert.ok(tariffCommand.safeParse(command).success);
  for (const wrong of [
    { recurring: true },
    { notify: true },
    { amount: undefined },
    { discount: { regularAmount: 75000, periods: null } },
  ]) {
    assert.equal(
      tariffCommand.safeParse({ ...command, ...wrong }).success,
      false,
    );
  }
});

await test("only the author settings can enable one or several complete club terms", () => {
  const current = {
    revision: 0,
    month: true,
    halfYear: true,
    year: true,
    lifetime: false,
  };
  assert.deepEqual(clubSales.parse(current), current);
  // A client that does not know the switch of three months leaves it as it is.
  const quarter = { ...current, quarter: true };
  assert.deepEqual(clubSales.parse(quarter), quarter);
  assert.equal(
    clubSales.safeParse({ ...current, quarter: "true" }).success,
    false,
  );
  assert.equal(
    clubSales.safeParse({ ...current, revision: -1 }).success,
    false,
  );
  assert.equal(
    clubSales.safeParse({ ...current, lifetime: undefined }).success,
    false,
  );
  assert.equal(
    clubSales.safeParse({ ...current, authorized: true }).success,
    false,
  );
  assert.equal(
    clubSales.safeParse({ ...current, month: "false" }).success,
    false,
  );
});

await test("a client gets only the terms it has said it can read", () => {
  assert.equal(clubPlansKnown(1, null, null), 1);
  assert.equal(clubPlansKnown(1, "2", null), 2);
  assert.equal(clubPlansKnown(1, null, "3"), 3);
  assert.equal(clubPlansKnown(1, "2", "3"), 3);
  // A later client reads everything this release can say.
  assert.equal(clubPlansKnown(1, "4", null), 4);
  for (const wrong of ["", "x", "-3", "3x", "1e3"])
    assert.equal(clubPlansKnown(2, wrong), 2, wrong);
  assert.deepEqual(
    ([1, 6, 12, null, 3] as const).map(clubPlansFor),
    [1, 1, 1, 2, 3],
  );
});
