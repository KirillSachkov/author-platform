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
    if (req.url?.startsWith("/api/v1/courses/knowledge"))
      return json(res, 200, { cards: [], topics: [], programmes: [] });
    if (req.url === "/api/v1/courses/library")
      return json(res, 200, {
        botFiles: [
          { id, title: "Памятка", content: "Текст", source: "video_demo" },
        ],
        courses: [],
        materials: [],
        purchases: null,
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/?tab=materials", session)).text();
  assert.match(html, /<span class="kc-title">Памятка<\/span>/);
  assert.ok(
    html.includes('href="/courses/library?filter=received#file-' + id + '"'),
  );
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
  assert.equal(html.split('<span class="kc-title">Свет и тень').length, 2);
  for (const course of courses) {
    assert.ok(
      html.includes(
        'href="/courses/' +
          course.id +
          "/lessons/" +
          id +
          '?from=%2Fcourses%2Flibrary"',
      ),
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

await test("forwarded delivery reads only its publication, with Markdown and without the current account", async (t) => {
  const id = crypto.randomUUID(),
    token = crypto.randomUUID();
  let seen = "";
  const web = await startWebFixture((req, res) => {
    if (req.url !== "/api/v1/lessons/" + id) return json(res, 401, {});
    seen = req.headers.cookie ?? "";
    return json(res, 200, {
      material: {
        id,
        title: "Рецепт",
        blocks: [
          {
            version: 1,
            alternatives: [],
            id: crypto.randomUUID(),
            body: {
              kind: "text",
              style: "markdown",
              text: "## Пример\n\n```ts\nfoo()\n```",
            },
          },
        ],
      },
      author: false,
      completed: null,
    });
  });
  t.after(web.close);
  const redirect = await fetch(
    web.url + "/lessons/" + id + "?delivery=" + token,
    { redirect: "manual" },
  );
  const page = await fetch(web.url + redirect.headers.get("location")!, {
    headers: {
      cookie:
        "session=other; " + redirect.headers.get("set-cookie")!.split(";")[0],
    },
  });
  const html = await page.text();
  assert.equal(seen, "publication_delivery=" + token);
  assert.match(html, /Скопировать для агента/);
  assert.match(html, /# Рецепт\n\n## Пример/);
  assert.ok(!html.includes(token) && !html.includes("Купить"));
  assert.match(html, /class="app[^>]*>.*<article class="lpad"/s);
  assert.match(html, /returnTo=%2Fcourses%2Flibrary%3Ffilter%3Dreceived/);
  assert.doesNotMatch(html, /data-bookmark|data-share|data-completed/);
});
await test("a delivered material opens as the reader's own page once the cabinet has it, and an expired link says so", async (t) => {
  const id = crypto.randomUUID(),
    target = crypto.randomUUID(),
    token = crypto.randomUUID();
  let owned = true;
  const block = (body: object) => ({
    version: 1,
    alternatives: [],
    id: crypto.randomUUID(),
    body,
  });
  const web = await startWebFixture((req, res) => {
    const cookies = req.headers.cookie ?? "";
    const forwarded = cookies === "publication_delivery=" + token;
    const signedIn = cookies.includes("session=reader");
    if (req.url === "/api/v1/courses/cabinet")
      return json(res, signedIn ? 200 : 401, signedIn ? cabinet : {});
    if (req.url !== "/api/v1/lessons/" + id) return json(res, 404, {});
    if (!forwarded && !(signedIn && owned)) return json(res, 403, {});
    return json(res, 200, {
      material: {
        id,
        title: "Рецепт",
        blocks: [
          block({ kind: "text", style: "markdown", text: "Вступление" }),
          block({ kind: "video", text: "Запись" }),
          block({ kind: "reference", text: "Соседний урок", target }),
        ],
      },
      author: false,
      completed: forwarded ? null : false,
      saved: forwarded ? null : true,
      needsTelegramLink: forwarded,
    });
  });
  t.after(web.close);
  const open = async (cookie: string) => {
    const reply = await fetch(web.url + `/lessons/${id}?received=1`, {
      headers: { cookie },
    });
    return { reply, html: await reply.text() };
  };
  const link = `publication_${id}=${token}`;
  const own = await open("session=reader; " + link);
  assert.match(own.html, /data-bookmark[^>]*aria-pressed="true"/);
  assert.match(own.html, /data-completed="false"/);
  assert.match(own.html, /Скопировать для агента/);
  assert.match(own.html, /Соседний урок/);
  assert.doesNotMatch(own.html, /Сохрани материал в кабинете/);
  assert.match(own.html, /# Рецепт\n\nВступление\n\nЗапись</);
  for (const old of ["", `; publication_${id}=${crypto.randomUUID()}`])
    assert.match(
      (await open("session=reader" + old)).html,
      /data-bookmark/,
      "the cabinet keeps the material after the link expires",
    );
  owned = false;
  const unlinked = await open("session=reader; " + link);
  assert.match(unlinked.html, /Проверить кабинет/);
  assert.doesNotMatch(unlinked.html, /data-bookmark|Соседний урок/);
  assert.equal(unlinked.reply.headers.get("referrer-policy"), "no-referrer");
  const expired = await open(`publication_${id}=${crypto.randomUUID()}`);
  assert.equal(expired.reply.status, 403);
  assert.match(expired.html, /Запроси материал снова в Telegram/);
  assert.match(expired.html, /class="app/);
  assert.equal((await open("")).reply.status, 410);
});
import { messageTarget } from "../packages/contracts/communications.js";
await test("author can narrow a broadcast to recipients of a release outside the club", () => {
  const target = {
    kind: "broadcast",
    recipients: "all",
    source: "video_1",
    publicationId: crypto.randomUUID(),
    topic: "Планы",
    excludeClub: true,
  };
  assert.deepEqual(messageTarget.parse(target), target);
  assert.ok(
    !messageTarget.safeParse({ ...target, publicationId: "draft" }).success,
  );
});
