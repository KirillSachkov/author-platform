import assert from "node:assert/strict";
import test from "node:test";
import { funnelCommand } from "../packages/contracts/funnels.js";
await test("author can issue a publication indefinitely or for a repeatable term through the shared funnel command", () => {
  const publicationId = crypto.randomUUID();
  for (const material of [
    { publicationId },
    { publicationId, days: 2, renewable: true },
  ]) {
    assert.ok(
      funnelCommand.safeParse({
        action: "save",
        slug: "template",
        expectedRevision: 0,
        draft: {
          title: "Шаблон",
          material,
          first: "end",
          steps: [{ id: "end", text: "Готово", delaySeconds: 0 }],
        },
      }).success,
    );
  }
});
