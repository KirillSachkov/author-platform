import assert from "node:assert/strict";
import { test } from "node:test";
import { json, readJson, startWebFixture } from "./web-auth.fixture.js";

const course = "00000000-0000-4000-8000-000000000001";
const draft = "00000000-0000-4000-8000-000000000002";
const order = "00000000-0000-4000-8000-000000000003";
const live = "00000000-0000-4000-8000-000000000004";
const author = {
  accountId: "fixture",
  email: "author@example.test",
  role: "author",
};
const paid = {
  id: order,
  title: "Курс <звука>",
  email: "buyer@example.test",
  amount: 490000,
  currency: "RUB",
  paid: true,
  issued: true,
  refunded: false,
};

const drafted = {
  version: 2,
  entries: [{ id: live, materialId: draft }],
  published: [],
  released: 2,
};
async function cabinet(refunded = false, programme: object = {}, count = 1) {
  const { released, ...state } = { ...drafted, ...programme };
  return startWebFixture(async (req, res) => {
    if (req.headers.cookie !== "session=author")
      return json(res, req.headers.cookie ? 403 : 401, { error: "closed" });
    switch (req.url) {
      case "/api/v1/funnels":
        return json(res, 200, {
          drafts: [],
          versions: [],
          sources: [],
          materials: [
            { id: draft, people: 3, engaged: 1, links: 5, opened: 2 },
          ],
          broadcasts: [
            {
              title: "Первый <выпуск>",
              preview: "Пример сообщения",
              channel: false,
              at: "2026-01-02T10:00:00Z",
              total: 3,
              delivered: 2,
              pending: 0,
              rejected: 1,
              unknown: 0,
              suppressed: 0,
            },
          ],
        });
      case "/api/v1/author":
        return json(res, 200, author);
      case "/api/v1/commerce/payments":
        return json(res, 200, [
          {
            order_id: order,
            connection: "tbank",
            external_id: "bank-1",
            amount: 490000,
            confirmed_at: new Date().toISOString(),
          },
        ]);
      case "/api/v1/commerce/offers":
        return json(res, 200, {
          offers: [
            {
              id: live,
              title: "Клуб на полгода",
              amount: 52000,
              currency: "RUB",
              methods: ["tbank"],
              parts: [
                {
                  kind: "club",
                  id: "00000000-0000-4000-8000-000000000040",
                  title: "Клуб",
                  days: null,
                  months: 6,
                  recurring: true,
                  discount: { periods: 2, regularAmount: 65000 },
                },
              ],
            },
            {
              id: order,
              title: paid.title,
              amount: 490000,
              currency: "RUB",
              methods: ["tbank"],
              parts: [
                { kind: "course", id: course, title: "Звук", days: null },
              ],
            },
          ],
          methods: ["tbank"],
        });
      case "/api/v1/support": {
        const command = (await readJson(req)) as { status?: string };
        const orders =
          command.status === "refunded" && !refunded
            ? []
            : [{ ...paid, refunded }];
        return json(res, 200, { orders, nextCursor: null });
      }
      case "/api/v1/courses": {
        const command = (await readJson(req)) as { action: string };
        return command.action === "list"
          ? json(res, 200, {
              courses: Array.from({ length: count }, () => ({
                id: course,
                title: "Звук",
              })),
            })
          : json(res, 200, {
              course: {
                id: course,
                title: "Звук",
                cover: "sound",
                ...state,
              },
              materials: [
                {
                  id: draft,
                  title: "Чистый голос",
                  version: 3,
                  released,
                  generation: 1,
                  open: false,
                },
              ],
            });
      }
      case "/api/v1/courses/club":
        return json(res, 200, { author: true, items: [], expires: null });
      case "/api/v1/courses/live":
        return json(res, 200, {
          items: [
            {
              id: live,
              courseId: null,
              title: "Разбор записей",
              at: "2026-11-27T16:00:00Z",
              link: "https://meet.example.test/live",
              version: 1,
              announced: true,
              started: true,
              materials: [],
              remind: false,
            },
          ],
        });
      case "/api/v1/materials":
        return json(res, 200, {
          matches: [
            {
              title: "Чистый голос",
              route: "/author/materials/" + draft,
              fragments: [
                {
                  blockId: live,
                  before: null,
                  text: "Запиши тишину",
                  after: null,
                },
              ],
            },
          ],
        });
      default:
        return json(res, 503, { error: "unavailable" });
    }
  });
}
const read = (url: string, cookie = "session=author") =>
  fetch(url, { headers: cookie ? { Cookie: cookie } : {} });

await test("the owner's pages open to the author only", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  for (const route of [
    "/author",
    "/author/settings",
    "/author/payments",
    "/author/support",
    "/author/funnels",
    "/author/telegram-stats",
    "/author/materials",
  ])
    for (const [cookie, status] of [
      ["", 401],
      ["session=buyer", 403],
      ["session=author", 200],
    ] as const) {
      const response = await read(web.url + route, cookie);
      assert.equal(response.status, status, route + " " + cookie);
      const page = await response.text();
      assert.equal(page.includes('href="/author/payments"'), status === 200);
      if (status !== 200) assert.match(page, /href="\/account"/);
      const policy = response.headers.get("content-security-policy") ?? "";
      assert.match(policy, /style-src 'self';/);
      assert.doesNotMatch(page, /<style/);
    }
});

await test("the overview shows real drafts, recordings and purchases", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const page = await (await read(web.url + "/author")).text();
  assert.match(page, /1 черновик в курсе «Звук»/);
  assert.match(page, /Эфир 27 ноября без записи/);
  assert.match(page, /buyer@example\.test/);
  assert.match(page, /Курс &lt;звука&gt;/);
  assert.match(page, /Выручка<\/span><span class="kv">4\s900\s₽/);
});

const placed = [{ id: live, materialId: draft }];
const states = [
  {
    name: "a title",
    structure: "Есть изменения: название",
    programme: { published: placed, released: 3, renamed: true },
    row: /Изменения в курсе «Звук»<\/span><span class="rts">Название</,
    badge: 'draft">Есть изменения',
  },
  {
    name: "a cover",
    structure: "Есть изменения: обложка",
    programme: { published: placed, released: 3, coverChanged: true },
    row: /Изменения в курсе «Звук»<\/span><span class="rts">Обложка</,
    badge: 'draft">Есть изменения',
  },
  {
    name: "the structure",
    structure: "Есть изменения: структура",
    programme: { published: [], released: 3 },
    row: /Изменения в курсе «Звук»<\/span><span class="rts">Структура</,
    badge: 'draft">Есть изменения',
  },
  {
    name: "all three beside a lesson",
    structure: "Есть изменения: название, обложка, структура",
    programme: { published: [], renamed: true, coverChanged: true },
    row: /1 черновик в курсе «Звук»<\/span><span class="rts">Чистый голос · Название, обложка, структура</,
    badge: 'draft">Есть черновики',
  },
  {
    name: "a programme that never came out",
    structure: "Не опубликована",
    programme: { published: null, entries: [], released: 3 },
    row: /Курс «Звук» не опубликован/,
    badge: 'draft">Черновик',
  },
];
for (const state of states)
  await test(`the author sees that ${state.name} is not published`, async (t) => {
    const web = await cabinet(false, state.programme);
    t.after(web.close);
    const overview = await (await read(web.url + "/author")).text();
    assert.match(overview, state.row);
    assert.doesNotMatch(overview, /всё опубликовано/);
    const content = await (await read(web.url + "/author/materials")).text();
    assert.ok(content.includes("badge " + state.badge), state.badge);
    assert.doesNotMatch(content, /badge ok">Опубликован/);
    // The editor of the same programme agrees.
    const editor = await (
      await read(web.url + "/author/courses/" + course)
    ).text();
    assert.match(editor, /изменени[а-я]* · черновик/);
    assert.ok(editor.includes(state.structure), state.structure);
  });

await test("a fully published programme needs no attention", async (t) => {
  const web = await cabinet(false, { published: placed, released: 3 });
  t.after(web.close);
  const overview = await (await read(web.url + "/author")).text();
  assert.match(overview, /Эфир 27 ноября без записи/);
  assert.doesNotMatch(overview, /курс[а-я]* «Звук»/i);
  const content = await (await read(web.url + "/author/materials")).text();
  assert.match(content, /badge ok">Опубликован/);
  const editor = await (
    await read(web.url + "/author/courses/" + course)
  ).text();
  assert.match(editor, /всё опубликовано/);
});

await test("many changed programmes leave room for a missing recording", async (t) => {
  const web = await cabinet(false, {}, 8);
  t.after(web.close);
  const overview = await (await read(web.url + "/author")).text();
  assert.equal(overview.match(/1 черновик в курсе/g)?.length, 4);
  assert.match(overview, /Эфир 27 ноября без записи/);
});

await test("a lesson placed twice is one draft everywhere", async (t) => {
  const twice = [...placed, { id: order, materialId: draft }];
  const web = await cabinet(false, { entries: twice, published: twice });
  t.after(web.close);
  const overview = await (await read(web.url + "/author")).text();
  assert.match(overview, /1 черновик в курсе «Звук»/);
  const editor = await (
    await read(web.url + "/author/courses/" + course)
  ).text();
  assert.match(editor, /1 изменение · черновик/);
});

await test("a refunded order leaves the revenue and is marked in the sales", async (t) => {
  const web = await cabinet(true);
  t.after(web.close);
  const page = await (await read(web.url + "/author/payments")).text();
  assert.match(page, /Выручка<\/span><span class="kv">0\s₽/);
  assert.match(page, /badge err">Возврат/);
  assert.match(page, /data-club-tariff/);
});

await test("the author sees the discounted payments and the regular price together", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const html = await (await read(web.url + "/author/payments")).text();
  assert.match(html, /2 платежа по 520\s₽, затем по 650\s₽ каждые 6 месяцев/);
  assert.doesNotMatch(html, /520\s₽ · каждые 6 месяцев/);
});

await test("the content page finds fragments and keeps creation", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const page = await (
    await read(web.url + "/author/materials?q=" + encodeURIComponent("тишина"))
  ).text();
  assert.match(
    page,
    new RegExp(`href="/author/courses/${course}/lessons/${draft}#${live}"`),
  );
  assert.match(page, /Запиши тишину/);
  assert.match(page, /value="тишина"/);
  assert.match(page, /id="create-course"/);
  assert.match(page, /data-create/);
  assert.match(page, /Есть черновики/);
});

await test("the settings lead to every working section of the author", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const page = await (await read(web.url + "/author/settings")).text();
  for (const route of [
    "/author/funnels",
    "/author/clients",
    "/author/events",
    "/author/diagnostics",
    "/author/live",
    "/author/announcements/new",
    "/account",
  ])
    assert.ok(page.includes(`href="${route}"`), route);
  const editor = await (await read(web.url + "/author/funnels")).text();
  assert.match(editor, /href="\/author\/telegram-stats"/);
  assert.match(page, /id="owner-notices"/);
  assert.match(page, /Карты · Т-Банк/);
  assert.doesNotMatch(page, /href="\/author\/profiles"/);
  // The verification routes belong to a local stand.
  assert.doesNotMatch(page, /href="\/author\/verification"/);
});

await test("author sees the same failed check and restore point as the diagnostic API", async (t) => {
  const report = {
    revision: "a".repeat(40),
    state: "current",
    report: {
      revision: "a".repeat(40),
      botMode: "controlled",
      checkedAt: "2026-03-01T10:00:00Z",
      recordedAt: "2026-03-01T09:52:00Z",
      restoredAt: "2026-03-01T09:55:00Z",
      restoredRecord: "2026-03-01T09:52:00Z",
      lossSeconds: 180,
      dailyCopies: 30,
      checks: {
        site: true,
        bot: false,
        payments: true,
        access: true,
        mail: true,
        video: null,
        backup: true,
        disk: true,
        critical: true,
      },
      telegram: "confirmed",
    },
  };
  const web = await startWebFixture((req, res) => {
    if (req.url !== "/api/v1/diagnostics") return json(res, 404, {});
    if (
      req.headers.cookie !== "session=author" &&
      req.headers.authorization !== "Bearer fixture"
    )
      return json(res, 403, {});
    return json(res, 200, report);
  });
  t.after(web.close);
  const page = await (await read(web.url + "/author/diagnostics")).text();
  assert.match(page, /Авторский бот.*Сбой/);
  assert.match(page, /управляемый бот/);
  assert.match(page, /Видео.*Нет данных/);
  assert.match(page, /180 с/);
  const api = await fetch(web.url + "/api/v1/diagnostics", {
    headers: { authorization: "Bearer fixture" },
  });
  assert.deepEqual(await api.json(), report);
  assert.equal((await fetch(web.url + "/author/diagnostics")).status, 403);
});

await test("the author can configure a club price schedule and optionally notify current subscribers", async (t) => {
  const web = await cabinet(true);
  t.after(web.close);
  const page = await (await read(web.url + "/author/payments")).text();
  for (const field of [
    "recurring",
    "price",
    "discountPrice",
    "periods",
    "notify",
  ])
    assert.ok(page.includes(`name="${field}"`), field);
  assert.match(page, /До прерывания подписки/);
});

await test("the author can open the tariff editor from both club and sales", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  for (const path of ["/author/club", "/author/payments"]) {
    const html = await (await read(web.url + path)).text();
    assert.ok(html.includes('href="#tariff"'), path);
    assert.ok(html.includes("data-club-tariff"), path);
  }
});

await test("Telegram statistics identify the mailing and its delivery outcome", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const page = await (await read(web.url + "/author/telegram-stats")).text();
  assert.match(page, /Первый &lt;выпуск&gt;/);
  assert.match(page, /Пример сообщения/);
  assert.match(page, /2 из 3/);
  assert.match(page, /Выдано ссылок/);
  assert.match(page, /1 из 3/);
});

await test("missing delivery metrics do not imply zero conversions", async (t) => {
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      drafts: [],
      versions: [],
      sources: [{ source: "summer", versionId: live, starts: 10 }],
      broadcasts: [],
      materials: [],
    }),
  );
  t.after(web.close);
  assert.equal((await read(web.url + "/author/telegram-stats")).status, 503);
});
