import assert from "node:assert/strict";
import { test } from "node:test";
import { clubEnrollmentPlan } from "../packages/contracts/club-enrollment.js";
import { decideEnrollment } from "../apps/server/modules/commerce/enrollment.js";

const start = "2030-01-02T10:00:00.000Z";
const end = "2030-01-03T10:00:00.000Z";
const plan = {
  revision: 3,
  mode: "waitlist",
  window: { mode: "open", startsAt: start, endsAt: end },
} as const;
const decide = (at: string, authorized: boolean, member = false) =>
  decideEnrollment(plan, Date.parse(at), authorized, member);

await test("the server opens at the exact start and closes at the end of the enrollment window", () => {
  assert.equal(decide("2030-01-02T09:59:59.999Z", true), "waitlist");
  assert.equal(decide(start, true), "open");
  assert.equal(decide("2030-01-03T09:59:59.999Z", true), "open");
  assert.equal(decide(end, true), "waitlist");
  assert.equal(decide(end, true, true), "open");
  const closed = { ...plan, mode: "closed" as const, window: null };
  assert.equal(
    decideEnrollment(closed, Date.parse(start), true, false),
    "closed",
  );
  assert.equal(decideEnrollment(closed, Date.parse(start), true, true), "open");
});

await test("neither scheduled nor manual opening enables payment before launch authorization", () => {
  assert.equal(decide(start, false), "closed");
  assert.equal(decide(start, false, true), "closed");
  assert.equal(decide(end, false), "waitlist");
  assert.equal(
    decideEnrollment(
      { ...plan, mode: "open", window: null },
      Date.parse(end),
      false,
      false,
    ),
    "closed",
  );
  assert.equal(
    clubEnrollmentPlan.safeParse({ ...plan, authorized: true }).success,
    false,
  );
});

await test("a schedule uses instants and rejects an empty or reversed interval", () => {
  assert.ok(clubEnrollmentPlan.safeParse(plan).success);
  for (const endsAt of [
    start,
    "2030-01-02T13:00:00+03:00",
    "2029-01-01T10:00:00Z",
    "2030-01-02T11:00",
  ]) {
    assert.equal(
      clubEnrollmentPlan.safeParse({
        ...plan,
        window: { ...plan.window, endsAt },
      }).success,
      false,
    );
  }
});
