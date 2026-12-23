import assert from "node:assert/strict";
import { test } from "node:test";
import { readOnce, shareReads } from "../packages/runtime/request-reads.js";

await test("one request reads the same facts once and the next request reads again", async () => {
  let reads = 0;
  const rights = (account: string) =>
    readOnce(["rights", account], () => Promise.resolve(++reads));
  const page = () =>
    shareReads(() => Promise.all([rights("a"), rights("a"), rights("b")]));
  assert.deepEqual(await page(), [1, 1, 2]);
  assert.deepEqual(await page(), [3, 3, 4]);
  // A command has no shared reads: it must see its own writes.
  assert.deepEqual([await rights("a"), await rights("a")], [5, 6]);
});
