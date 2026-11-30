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

await test("Home links a delivered file to its private library entry and shows its source", async (t) => {
  const id = "a".repeat(64);
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/account")
      return json(res, 200, {
        accountId: "reader",
        email: "reader@example.test",
        role: "buyer",
      });
    if (req.url?.startsWith("/api/v1/courses/knowledge?"))
      return json(res, 200, {
        cards: [
          {
            file: true,
            id,
            title: "Памятка",
            source: "video_demo",
            recent: "2026-01-03T00:00:00Z",
          },
        ],
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  const html = await (
    await fetch(web.url + "/", { headers: { Cookie: "session=reader" } })
  ).text();
  assert.match(html, /Недавние материалы<\/h2>/);
  assert.ok(html.includes('href="/courses/library#file-' + id + '"'));
  assert.match(html, /Получено в боте · video_demo/);
});

await test("one knowledge card links to both permitted course placements", async (t) => {
  const id = crypto.randomUUID();
  const courses = ["Акварель", "Рисунок"].map((title) => ({
    id: crypto.randomUUID(),
    title,
  }));
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url?.includes("/knowledge")
        ? {
            cards: [
              {
                id,
                title: "Свет и тень",
                route: "/lessons/" + id,
                saved: false,
                course: courses[0]!.title,
                courses,
                open: false,
                recent: null,
                received: [],
                repeat: null,
              },
            ],
          }
        : { courses: [], materials: [], purchases: [] },
    ),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/courses/library")).text();
  assert.equal(html.split("Свет и тень").length, 2);
  for (const course of courses) {
    assert.ok(
      html.includes('href="/courses/' + course.id + "/lessons/" + id + '"'),
    );
    assert.ok(html.includes(course.title));
  }
});
