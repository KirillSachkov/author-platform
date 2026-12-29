import assert from "node:assert/strict";
import { test } from "node:test";
import { crmReply, uuid } from "./crm.fixture.js";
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
async function cabinet(
  refunded = false,
  programme: object = {},
  report = true,
) {
  const { released, ...state } = { ...drafted, ...programme };
  return startWebFixture(async (req, res) => {
    if (req.headers.cookie !== "session=author")
      return json(res, req.headers.cookie ? 403 : 401, { error: "closed" });
    switch (req.url) {
      case "/api/v1/author":
        return json(res, 200, author);
      case "/api/v1/crm":
        return report
          ? json(res, 200, crmReply(await readJson(req)))
          : json(res, 503, {});
      case "/api/v1/commerce/club-sales":
        // The switch of three months is only for who says it can read it.
        return json(res, 200, {
          ...{ revision: 4, month: true, halfYear: false, year: true },
          lifetime: false,
          ...(req.headers["x-club-plans"] === "3" ? { quarter: true } : {}),
        });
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
              courses: [{ id: course, title: "Звук" }],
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
    "/author/settings",
    "/author/payments",
    "/author/support",
    "/author/funnels",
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

const placed = [{ id: live, materialId: draft }];
const states = [
  {
    name: "a title",
    structure: "Есть изменения: название",
    programme: { published: placed, released: 3, renamed: true },
    badge: 'draft">Есть изменения',
  },
  {
    name: "a cover",
    structure: "Есть изменения: обложка",
    programme: { published: placed, released: 3, coverChanged: true },
    badge: 'draft">Есть изменения',
  },
  {
    name: "the structure",
    structure: "Есть изменения: структура",
    programme: { published: [], released: 3 },
    badge: 'draft">Есть изменения',
  },
  {
    name: "all three beside a lesson",
    structure: "Есть изменения: название, обложка, структура",
    programme: { published: [], renamed: true, coverChanged: true },
    badge: 'draft">Есть черновики',
  },
  {
    name: "a programme that never came out",
    structure: "Не опубликована",
    programme: { published: null, entries: [], released: 3 },
    badge: 'draft">Черновик',
  },
];
for (const state of states)
  await test(`the author sees that ${state.name} is not published`, async (t) => {
    const web = await cabinet(false, state.programme);
    t.after(web.close);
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

await test("a fully published programme has nothing to publish", async (t) => {
  const web = await cabinet(false, { published: placed, released: 3 });
  t.after(web.close);
  const content = await (await read(web.url + "/author/materials")).text();
  assert.match(content, /badge ok">Опубликован/);
  const editor = await (
    await read(web.url + "/author/courses/" + course)
  ).text();
  assert.match(editor, /всё опубликовано/);
});

await test("a lesson placed twice is one draft everywhere", async (t) => {
  const twice = [...placed, { id: order, materialId: draft }];
  const web = await cabinet(false, { entries: twice, published: twice });
  t.after(web.close);
  const editor = await (
    await read(web.url + "/author/courses/" + course)
  ).text();
  assert.match(editor, /1 изменение · черновик/);
});

await test("the sales name the buyer, the source and the kind of every payment", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const page = await (await read(web.url + "/author/payments")).text();
  assert.match(page, /Выручка<\/span><span class="cr-value">[1-9][\d\s]*₽/);
  assert.match(page, /badge err">Возврат/);
  assert.match(page, /Тир-лист &lt;моделей&gt;<\/span><\/td>/);
  assert.match(page, /Клуб &lt;на месяц&gt;<\/a><span class="rts">Продление/);
  assert.match(page, /href="\/author\/payments\?person=/);
  const card = await (
    await read(web.url + "/author/payments?person=" + uuid(100))
  ).text();
  assert.match(card, /role="dialog"/);
});

await test("the tariffs stay when the report of the sales fails", async (t) => {
  const web = await cabinet(false, {}, false);
  t.after(web.close);
  const page = await (await read(web.url + "/author/payments")).text();
  assert.match(page, /Не удалось загрузить отчёт/);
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
    "/author/materials",
    "/author/club",
    "/author/resources",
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
  assert.match(editor, /href="\/author\/bot\/funnels"/);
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
  assert.match(page, /<option value="3">3 месяца<\/option>/);
});

await test("both forms of the terms on sale show every switch as it is", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  for (const path of ["/author/club", "/author/payments"]) {
    const html = await (await read(web.url + path)).text();
    const switches = html.matchAll(/name="(\w+)" (checked)?>([^<]+)<\/label>/g);
    assert.deepEqual(
      [...switches].map(([, name, on, title]) => [name, title, !!on]),
      [
        ["month", "1 месяц", true],
        ["quarter", "3 месяца", true],
        ["halfYear", "6 месяцев", false],
        ["year", "12 месяцев", true],
        ["lifetime", "Бессрочно", false],
      ],
      path,
    );
  }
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
