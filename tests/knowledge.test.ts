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
  club: { lifetime: true, expires: null, previous: null },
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

await test("the old address of personal materials opens a delivered file in Knowledge", async (t) => {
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
  assert.match(html, /Памятка/);
  assert.ok(html.includes(id));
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
              text: "## Пример\n\n```ts\nfoo()\n```\n\n[Файл](https://example.test/data?X-Amz-Signature=synthetic) и [сайт](https://example.test/open)",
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
  // The text for an agent leaves out a link that carries a signature.
  const copied = /data-delivery-text[^>]*>([^<]*)</.exec(html)?.[1];
  assert.ok(copied);
  assert.ok(copied.includes("https://example.test/open"));
  assert.ok(!copied.includes("X-Amz-Signature"));
  assert.ok(!html.includes(token) && !html.includes("Купить"));
  assert.match(html, /class="app[^>]*>.*<article class="lpad alone"/s);
});
await test("a material from the bot opens alone for everyone, and an expired link leads its owner to the cabinet", async (t) => {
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
      deferPlayback: true,
      completed: forwarded ? null : false,
      saved: forwarded ? null : true,
    });
  });
  t.after(web.close);
  const open = async (cookie: string) => {
    const reply = await fetch(web.url + `/lessons/${id}?received=1`, {
      headers: { cookie },
      redirect: "manual",
    });
    return { reply, html: await reply.text() };
  };
  const link = `publication_${id}=${token}`;
  // Neither a guest nor a signed-in reader gets a way to the rest of the site.
  for (const cookie of [link, "session=reader; " + link]) {
    const { reply, html } = await open(cookie);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("referrer-policy"), "no-referrer");
    assert.match(html, /Скопировать для агента/);
    assert.match(html, /<section[^>]* data-recording-player/);
    assert.match(html, /# Рецепт\n\nВступление\n\nЗапись</);
    assert.doesNotMatch(html.replace(/<head>.*<\/head>/s, ""), /<a\b|<nav\b/);
    assert.doesNotMatch(html, /data-bookmark|data-completed|Соседний урок/);
  }
  const old = `publication_${id}=${crypto.randomUUID()}`;
  for (const cookie of ["session=reader", "session=reader; " + old]) {
    const { reply } = await open(cookie);
    assert.equal(reply.status, 303);
    assert.equal(reply.headers.get("location"), "/lessons/" + id);
  }
  owned = false;
  for (const [cookie, status] of [
    ["session=reader; " + old, 403],
    [old, 403],
    ["", 410],
  ] as const) {
    const { reply, html } = await open(cookie);
    assert.equal(reply.status, status);
    assert.match(html, /Запроси материал снова в Telegram/);
    assert.doesNotMatch(html.replace(/<head>.*<\/head>/s, ""), /<a\b|<nav\b/);
  }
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
