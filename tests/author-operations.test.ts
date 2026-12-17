import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { authorCall } from "../packages/contracts/author-api.js";
import { requiredPermissions } from "../packages/contracts/author-permissions.js";

function allowed(tool: string, command: unknown, ...permissions: string[]) {
  const operation = authorCall.parse({ tool, command });
  return requiredPermissions(operation).every((p) => permissions.includes(p));
}

await test("draft rights never include publishing a lesson, notifying readers or sending a test", () => {
  const lesson = {
    action: "addLesson",
    courseId: randomUUID(),
    title: "Первый урок",
    text: "Задача",
    version: 1,
    publish: false,
  };
  assert.ok(allowed("programme", lesson, "draft"));
  assert.equal(
    allowed("programme", { ...lesson, publish: true }, "draft"),
    false,
  );
  assert.equal(
    allowed(
      "funnel",
      {
        action: "test",
        slug: "lesson",
        expectedRevision: 2,
        operationId: randomUUID(),
      },
      "draft",
    ),
    false,
  );
  const live = {
    action: "live",
    command: { action: "start", id: randomUUID(), version: 1, notify: true },
  };
  assert.equal(allowed("programme", live, "publish"), false);
  assert.ok(allowed("programme", live, "publish", "send"));
});

await test("consulting a sales plan cannot change it and client rights cannot be supplied in a call", () => {
  assert.ok(allowed("sales", { action: "enrollment" }, "read"));
  const plan = { revision: 0, mode: "closed", window: null };
  assert.equal(
    allowed("sales", { action: "setEnrollment", plan }, "read", "draft"),
    false,
  );
  assert.ok(allowed("sales", { action: "setEnrollment", plan }, "sales"));
  assert.equal(
    authorCall.safeParse({
      tool: "sales",
      command: { action: "setEnrollment", plan },
      permissions: ["sales"],
    }).success,
    false,
  );
  assert.equal(
    authorCall.safeParse({ tool: "workshop", command: { action: "wait" } })
      .success,
    false,
  );
  assert.equal(
    authorCall.safeParse({
      tool: "workshop",
      command: { action: "list", token: "other" },
    }).success,
    false,
  );
  assert.equal(
    authorCall.safeParse({ tool: "settings", command: { action: "connect" } })
      .success,
    false,
  );
});
