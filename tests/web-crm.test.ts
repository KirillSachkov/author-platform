import assert from "node:assert/strict";
import { test } from "node:test";
import { crmReply, uuid } from "./crm.fixture.js";
import { json, readJson, startWebFixture } from "./web-auth.fixture.js";

const statistics = {
  drafts: [],
  versions: [],
  sources: [],
  materials: [{ id: uuid(90), people: 3, engaged: 1, links: 5, opened: 2 }],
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
};
const clock = (utc: string, local: string) => ({ utc, local });
const nobody = {
  delivered: 0,
  rejected: 0,
  unknown: 0,
  suppressed: 0,
  waiting: 0,
};
const spring = {
  id: uuid(271),
  title: "Весна <1>",
  mode: "open",
  status: "open",
  startsAt: clock("2030-01-02T07:00:00.000Z", "2030-01-02 10:00"),
  endsAt: clock("2030-01-05T07:00:00.000Z", "2030-01-05 10:00"),
  earlyAt: null,
  after: "waitlist",
  messages: {
    revision: 1,
    state: "approved",
    items: [
      {
        key: "opening",
        enabled: true,
        when: { from: "start", minutes: 0 },
        text: "Открыли <b>",
        button: { label: "В клуб" },
        at: clock("2030-01-02T07:00:00.000Z", "2030-01-02 10:00"),
        outcomes: { ...nobody, delivered: 2 },
      },
    ],
  },
};
const windowsReply = (action: string): object =>
  action === "statistics"
    ? {
        windows: [
          {
            window: spring.id,
            title: spring.title,
            status: "open",
            waited: 5,
            received: 2,
            opened: 1,
            bought: 1,
            boughtAll: 3,
          },
        ],
      }
    : {
        revision: 7,
        timeZone: "Europe/Moscow",
        now: clock("2030-01-03T07:00:00.000Z", "2030-01-03 10:00"),
        mode: "waitlist",
        effective: "closed",
        next: { at: spring.endsAt, mode: "waitlist" },
        payment: {
          authorized: false,
          open: false,
          explanation: "Нет разрешения владельца.",
        },
        invitation: null,
        list: { waiting: 5, agreed: 2, withoutConsent: 2, stopped: 1 },
        windows: [spring],
      };
async function cabinet(funnels: object = statistics) {
  const seen: { url: string; body: unknown; cookie: string | undefined }[] = [];
  const web = await startWebFixture(async (req, res) => {
    const body = req.method === "POST" ? await readJson(req) : null;
    seen.push({ url: req.url!, body, cookie: req.headers.cookie });
    if (req.url === "/api/v1/apps/open")
      return json(res, 403, { error: "invalid_launch" });
    if (req.headers.cookie !== "session=author")
      return json(res, req.headers.cookie ? 403 : 401, { error: "closed" });
    if (req.url === "/api/v1/funnels") return json(res, 200, funnels);
    if (req.url === "/api/v1/commerce/club-windows")
      return json(res, 200, windowsReply((body as { action: string }).action));
    if (req.url !== "/api/v1/crm") return json(res, 503, {});
    const reply = crmReply(body);
    return reply ? json(res, 200, reply) : json(res, 404, {});
  });
  const read = async (path: string, cookie = "session=author") => {
    const reply = await fetch(web.url + path, {
      headers: cookie ? { cookie } : {},
      redirect: "manual",
    });
    return { reply, page: await reply.text() };
  };
  return { ...web, read, seen };
}
const pages = [
  "/author",
  "/author/bot",
  "/author/bot/funnels",
  "/author/bot/funnels?source=tier",
  "/author/bot/people",
  "/author/bot/mail",
  "/author/people",
  "/author/learning",
  "/author/members",
  "/author/waitlist",
];

await test("the CRM opens to the author only", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  for (const path of pages)
    for (const [cookie, status] of [
      ["", 401],
      ["session=buyer", 403],
      ["session=author", 200],
    ] as const) {
      const { reply, page } = await web.read(path, cookie);
      assert.equal(reply.status, status, path + " " + cookie);
      assert.equal(reply.headers.get("cache-control"), "no-store");
      assert.equal(page.includes('href="/author/bot"'), status === 200);
      assert.doesNotMatch(page, /<style|<script>/);
    }
});

await test("the menu separates the bot, the site and the club", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { page } = await web.read("/author/bot/people");
  for (const group of ["Telegram-бот", "Платформа", "Клуб", "Настройка"])
    assert.ok(page.includes(`<h2 class="cr-group">${group}</h2>`), group);
  assert.match(
    page,
    /href="\/author\/bot\/people" aria-current="page"><svg[^]*?Подписчики<span class="cr-n">180</,
  );
  // Materials and courses are edited through agents.
  assert.doesNotMatch(page, /href="\/author\/materials"/);
});

await test("the overview joins the bot, the site, the club and the money", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { page } = await web.read("/author");
  const value = (label: string) =>
    new RegExp(`${label}</span><span class="cr-value">([^<]*)<`).exec(
      page,
    )?.[1];
  assert.equal(value("Люди в боте"), "180");
  assert.equal(value("Аккаунты на сайте"), "60");
  assert.equal(value("Платят за клуб"), "12");
  assert.match(page, /полный доступ ещё у 3/);
  assert.match(page, /с полным доступом: клуб открыт им без подписки/);
  assert.match(value("Выручка за месяц") ?? "", /₽$/);
  assert.match(page, /1 списание за клуб не прошло/);
  assert.match(page, /href="\/author\/bot\/funnels\?source=tier"/);
  assert.match(page, /Тир-лист &lt;моделей&gt;/);
  assert.doesNotMatch(page, /<моделей>/);
});

await test("a funnel shows its steps and people, an unknown one is not found", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { page } = await web.read(
    "/author/bot/funnels?source=tier&filter=reachable&q=%40sample_1",
  );
  assert.match(page, /<li><b>100<\/b>[^]*?Запустили бот/);
  assert.match(page, /Открытия приложений записываются с /);
  assert.match(page, /id="manual-views"/);
  assert.match(page, /name="source" value="tier"/);
  assert.deepEqual(
    web.seen.find((s) => (s.body as { action?: string }).action === "people")
      ?.body,
    {
      action: "people",
      audience: "bot",
      query: "@sample_1",
      offset: 0,
      filter: "reachable",
      source: "tier",
    },
  );
  assert.equal(
    (await web.read("/author/bot/funnels?source=missing")).reply.status,
    404,
  );
});

await test("a card opens over the list by its address and leads to the chat", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { page } = await web.read(
    `/author/bot/people?filter=account&person=${uuid(103)}`,
  );
  assert.match(page, /role="dialog"/);
  assert.match(page, /href="https:\/\/t\.me\/sample_9" target="_blank"/);
  assert.ok(page.includes(`/author/support/students/${uuid(103)}`));
  assert.match(page, /Открыто приложение/);
  // Closing keeps the filter of the list.
  assert.match(page, /data-close href="\/author\/bot\/people\?filter=account"/);
  for (const person of ["tg-404", "%3Cb%3E"]) {
    const missing = await web.read("/author/bot/people?person=" + person);
    assert.equal(missing.reply.status, 200);
    assert.doesNotMatch(missing.page, /role="dialog"/);
  }
});

await test("mailings and materials show their delivery", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const mail = (await web.read("/author/bot/mail")).page;
  assert.match(mail, /Первый &lt;выпуск&gt;/);
  assert.match(mail, /Пример сообщения/);
  assert.match(mail, />2 <span class="mut">67%</);
  // The alert of the overview leads to the people it counts.
  assert.match(mail, /id="undelivered"[^]*?Материал воронки[^]*?Рассылка/);
  const funnels = (await web.read("/author/bot/funnels")).page;
  assert.match(funnels, /Снятая публикация · 00000000/);
  assert.match(funnels, />1 <span class="mut">33%</);
});

await test("missing delivery metrics do not imply zero conversions", async (t) => {
  const web = await cabinet({
    ...statistics,
    sources: [{ source: "summer", versionId: uuid(91), starts: 10 }],
  });
  t.after(web.close);
  const mail = (await web.read("/author/bot/mail")).page;
  assert.match(mail, /Не удалось загрузить рассылки/);
  const { reply, page } = await web.read("/author/bot/funnels");
  assert.equal(reply.status, 200);
  assert.match(page, /Не удалось загрузить материалы/);
});

await test("the former statistics lead to the funnels", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { reply } = await web.read("/author/telegram-stats");
  assert.equal(reply.status, 302);
  assert.equal(reply.headers.get("location"), "/author/bot/funnels");
});

await test("an opening of an app passes from the same site without a session", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const send = (origin: string, body = { app: "/tier/", initData: "x=1" }) =>
    fetch(web.url + "/api/v1/apps/open", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        cookie: "session=author",
      },
      body: JSON.stringify(body),
    });
  assert.equal((await send("https://other.example.test")).status, 403);
  assert.equal(
    (await send(web.url, { app: "/tier/", initData: "x".repeat(7000) })).status,
    413,
  );
  assert.equal(web.seen.length, 0);
  assert.equal((await send(web.url)).status, 403);
  assert.deepEqual(web.seen, [
    {
      url: "/api/v1/apps/open",
      body: { app: "/tier/", initData: "x=1" },
      cookie: undefined,
    },
  ]);
});

await test("the waitlist page shows what the agent sees and changes nothing", async (t) => {
  const web = await cabinet();
  t.after(web.close);
  const { page } = await web.read("/author/waitlist?filter=agreed");
  assert.match(page, /Нет разрешения владельца/);
  assert.match(page, /Весна &lt;1&gt;/);
  assert.match(page, /Открыли &lt;b&gt;/);
  assert.match(page, /ждали 5, получили сообщение 2, открыли предложение 1/);
  assert.match(page, /получили 2/);
  assert.match(page, /filter=agreed"[^>]*aria-current="true"/);
  assert.doesNotMatch(page, /method="post"|data-enrollment/);
  assert.ok(
    web.seen.some(
      ({ body }) => (body as { filter?: string } | null)?.filter === "agreed",
    ),
  );
});
