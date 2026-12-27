import test from "node:test";
import assert from "node:assert/strict";
import { authorCall } from "../packages/contracts/author-api.js";

await test("club resources accept a link without advice and reject unsafe or ambiguous destinations", () => {
  const save = (url: string) =>
    authorCall.safeParse({
      tool: "club",
      command: {
        action: "saveResource",
        draft: {
          title: "Студия",
          url,
          description: "Собрать макет",
          type: "Приложение",
          topics: ["Дизайн"],
        },
      },
    }).success;
  assert.equal(save("https://example.test/editor"), true);
  for (const url of [
    "javascript:alert(1)",
    "https://user@example.test/",
    "//example.test/",
    "https://example.test/\nnext",
  ])
    assert.equal(save(url), false);
});
import { requiredPermissions } from "../packages/contracts/author-permissions.js";
await test("only publication grants allow making resources visible or hiding them", () => {
  for (const action of ["publishResource", "hideResource"]) {
    const call = authorCall.parse({
      tool: "club",
      command: {
        action,
        id: "00000000-0000-4000-8000-000000000001",
        version: 2,
      },
    });
    assert.deepEqual(requiredPermissions(call), ["publish"]);
  }
});
