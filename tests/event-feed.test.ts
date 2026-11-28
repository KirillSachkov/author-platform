import assert from "node:assert/strict";
import test from "node:test";
import { eventPage } from "../packages/contracts/event-feed.js";

await test("a reader resumes beyond the safe integer range without rounding", () => {
  assert.deepEqual(
    eventPage(new URLSearchParams("after=9007199254740993&limit=1")),
    { after: "9007199254740993", limit: 1 },
  );
  for (const query of [
    "after=-1",
    "after=9223372036854775808",
    "after=1&after=2",
    "limit=101",
    "limit=0",
  ]) {
    assert.equal(eventPage(new URLSearchParams(query)), null);
  }
});
