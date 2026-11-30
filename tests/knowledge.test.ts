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

import { startWebFixture, json } from "./web-auth.fixture.js";
await test("knowledge reports an interrupted request and keeps prior bot files out of saved and unrelated search results", async (t) => {
  let offline = true;
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/library") {
      if (offline) {
        res.destroy();
        return;
      }
      return json(res, 200, {
        courses: [],
        materials: [],
        purchases: [],
        botFiles: [{ title: "Старый шаблон", content: "Файл из бота" }],
      });
    }
    return json(res, 200, { cards: [] });
  });
  t.after(web.close);
  const page = async (query: string) =>
    (await fetch(web.url + "/courses/library" + query)).text();
  assert.match(await page(""), /Попробовать снова/);
  offline = false;
  assert.doesNotMatch(await page("?filter=saved"), /Старый шаблон/);
  assert.doesNotMatch(await page("?q=nonexistent"), /Старый шаблон/);
  assert.match(await page("?filter=received"), /Старый шаблон/);
});
