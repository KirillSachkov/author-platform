import assert from "node:assert/strict";
import test from "node:test";
import { handleDelegation } from "../apps/server/modules/delegation/index.js";
import {
  contextPath,
  connectPath,
  revokePath,
} from "../packages/contracts/delegation.js";

await test("guest cannot open the author context or manage a connection", async () => {
  for (const path of [contextPath, connectPath, revokePath]) {
    const result = await handleDelegation(
      new Request(new URL(path, "http://localhost"), {
        method: path === contextPath ? "GET" : "POST",
      }),
    );
    assert.equal(result.status, 401);
  }
});
