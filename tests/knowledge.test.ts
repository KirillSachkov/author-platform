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
const cabinet = {
  email: "reader@example.test",
  author: false,
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
};
const session = { headers: { Cookie: "session=reader" } };
await test("knowledge reports an interrupted request and keeps prior bot files out of saved and unrelated search results", async (t) => {
  let offline = true;
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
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
    (await fetch(web.url + "/courses/library" + query, session)).text();
  assert.match(await page(""), /Повторить/);
  offline = false;
  assert.doesNotMatch(await page(""), /Старый шаблон/);
  assert.doesNotMatch(await page("?filter=saved"), /Старый шаблон/);
  assert.doesNotMatch(await page("?q=nonexistent"), /Старый шаблон/);
  assert.match(await page("?filter=received"), /Старый шаблон/);
});

await test("Home links a delivered file to its private library entry and shows its source", async (t) => {
  const id = "a".repeat(64);
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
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
  const html = await (await fetch(web.url + "/", session)).text();
  assert.match(html, /Мои материалы<\/h2>/);
  assert.ok(
    html.includes('href="/courses/library?filter=received#file-' + id + '"'),
  );
  assert.match(html, /Получен в боте · video_demo/);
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
      req.url?.includes("/cabinet")
        ? cabinet
        : req.url?.includes("/knowledge")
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
  const html = await (
    await fetch(web.url + "/courses/library", session)
  ).text();
  assert.equal(html.split('<span class="mtitle">Свет и тень').length, 2);
  for (const course of courses) {
    assert.ok(
      html.includes('href="/courses/' + course.id + "/lessons/" + id + '"'),
    );
    assert.ok(html.includes(course.title));
  }
});

await test("ordinary home separates funnel publications from general materials", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (req.url === "/api/v1/courses/knowledge")
      return json(res, 200, {
        cards: ["Раздача", "Обычная статья"].map((title, i) => {
          const id = crypto.randomUUID();
          return {
            id,
            title,
            route: "/lessons/" + id,
            funnel: i === 0,
            open: true,
            saved: false,
            course: null,
            recent: null,
            received: [],
            repeat: null,
          };
        }),
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/", session)).text();
  assert.match(html, /Обычная статья/);
  assert.doesNotMatch(html, /Раздача/);
});
