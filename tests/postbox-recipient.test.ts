import assert from "node:assert/strict";
import test from "node:test";
import {
  postboxRecipient,
  receives,
} from "../apps/server/modules/identity/adapters/postbox.js";

await test("the stand writes only to its confirmed address", () => {
  const owner = postboxRecipient.parse("owner@example.com");
  assert.equal(receives(owner, "Owner@Example.com"), true);
  assert.equal(receives(owner, "learner@example.com"), false);
});

await test("the working site writes to every member once it names any", () => {
  assert.equal(
    receives(postboxRecipient.parse("any"), "learner@example.com"),
    true,
  );
});

await test("a missing or misspelt recipient does not open the mail", () => {
  for (const value of [undefined, "", "*", "all"])
    assert.equal(postboxRecipient.safeParse(value).success, false);
});
