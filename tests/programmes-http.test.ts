import assert from "node:assert/strict";
import test from "node:test";
import { programmeCommand } from "../packages/contracts/programmes.js";

await test("publishing content preserves visibility unless the author changes a reviewed publication", () => {
  const lesson = {
    materialId: "65a339d1-7009-4930-a644-1809b7111e87",
    version: 3,
  };
  const accepts = (intent: object) =>
    programmeCommand.safeParse({
      action: "publishLessons",
      lessons: [{ ...lesson, ...intent }],
    }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({ open: true }), false);
  assert.equal(
    accepts({ visibility: { open: false, expectedGeneration: 4 } }),
    true,
  );
});
