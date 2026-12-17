import assert from "node:assert/strict";
import { test } from "node:test";
import { cabinetView } from "../packages/contracts/cabinet.js";
import { accountView, authorView } from "../packages/contracts/identity.js";

await test("only a buyer may omit an email from account and cabinet responses", () => {
  const account = { accountId: "test", email: null, role: "buyer" };
  const cabinet = {
    email: null,
    author: false,
    club: { expires: null, previous: null },
    mine: 0,
    lives: false,
    navigator: false,
    courses: [],
  };
  assert.ok(accountView.safeParse(account).success);
  assert.ok(cabinetView.safeParse(cabinet).success);
  assert.ok(!accountView.safeParse({ ...account, role: "author" }).success);
  assert.ok(!cabinetView.safeParse({ ...cabinet, author: true }).success);
  const author = { ...account, role: "author", email: "author@example.test" };
  assert.ok(accountView.safeParse(author).success);
  assert.ok(authorView.safeParse(author).success);
  assert.ok(
    cabinetView.safeParse({ ...cabinet, author: true, email: author.email })
      .success,
  );
});
