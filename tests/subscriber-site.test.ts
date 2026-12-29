import assert from "node:assert/strict";
import test from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const course = "11111111-1111-4111-8111-111111111111";
const lesson = "22222222-2222-4222-8222-222222222222";
const closed = "33333333-3333-4333-8333-333333333333";
const expired = "44444444-4444-4444-8444-444444444444";
const cabinet = {
  email: "reader@example.test",
  author: false,
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
};
const card = (id: string, title: string, more: object) => ({
  id,
  title,
  route: "/lessons/" + id,
  saved: false,
  course: null,
  open: false,
  recent: null,
  received: [],
  repeat: null,
  ...more,
});
const receipt = {
  source: "Ролик",
  expires: null,
  active: true,
  renewable: true,
};
const session = { headers: { cookie: "session=reader" }, redirect: "manual" };

async function site(
  t: { after(end: () => unknown): void },
  view: { cabinet?: object | null } = {},
) {
  const rights = view.cabinet === undefined ? cabinet : view.cabinet;
  const web = await startWebFixture((req, res) => {
    const signed = req.headers.cookie?.includes("session=reader");
    switch (req.url) {
      case "/api/v1/courses/cabinet":
        return signed
          ? json(res, rights ? 200 : 503, rights ?? {})
          : json(res, 401, {});
      case "/api/v1/account":
        return signed
          ? json(res, 200, {
              accountId: "reader",
              role: "buyer",
              email: "reader@example.test",
            })
          : json(res, 401, {});
      case "/api/v1/courses/knowledge?filter=received":
        return json(res, 200, {
          cards: [
            card(lesson, "Гайд из бота", { received: [receipt] }),
            card(expired, "Старая памятка", {
              route: null,
              received: [
                { ...receipt, expires: "2025-01-01T00:00:00Z", active: false },
              ],
              repeat: "https://t.me/example_bot?start=f_video",
            }),
            card(closed, "Открытый всем", { open: true }),
          ],
        });
      case "/api/v1/courses/library":
        return json(res, 200, {
          botFiles: [{ title: "Шаблон", content: "Текст" }],
          courses: [],
          materials: [],
          purchases: [],
        });
      case "/api/v1/lessons/" + lesson:
        return json(res, 200, {
          material: {
            id: lesson,
            title: "Гайд из бота",
            blocks: [
              {
                version: 1,
                alternatives: [],
                id: crypto.randomUUID(),
                body: { kind: "text", style: "paragraph", text: "Начало" },
              },
              {
                version: 1,
                alternatives: [],
                id: crypto.randomUUID(),
                body: { kind: "reference", text: "Дальше", target: closed },
              },
            ],
          },
          author: false,
          completed: signed ? false : null,
          saved: signed ? false : null,
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: null });
      case "/api/v1/commerce/offers?enrollment=1":
        return json(res, 200, {
          offers: [],
          enrollment: { mode: "closed", revision: 0, waiting: false },
        });
      case "/api/v1/courses/club":
        return signed
          ? json(res, 200, {
              expires: null,
              previous: null,
              items: [],
              author: false,
            })
          : json(res, 401, {});
      default:
        return req.url?.includes("/lessons/")
          ? json(res, 403, {
              error: "course_required",
              club: req.url.endsWith(closed),
            })
          : json(res, 503, {});
    }
  });
  t.after(web.close);
  return (path: string, options: RequestInit = session as RequestInit) =>
    fetch(web.url + path, options);
}
const navigation =
  /<nav class="(?:side|nav|gnav)"|<header class="ghead"|class="section-tabs"|href="\/(?:account|courses)[/?"]/;

await test("a reader without a subscription has the received materials, the subscription and the way out", async (t) => {
  const open = await site(t);
  const page = await (await open("/")).text();
  assert.doesNotMatch(page, navigation);
  assert.match(page, /href="\/lessons\/22222222[^"]*"[^>]*>.*?Гайд из бота/s);
  assert.match(page, /Шаблон/);
  assert.match(page, /Старая памятка.*start=f_video/s);
  assert.doesNotMatch(page, /Открытый всем/);
  assert.match(page, /class="lapse" href="\/club"/);
  assert.match(page, /data-sign-out/);
  const club = await open("/club");
  assert.equal(club.status, 200);
  const text = await club.text();
  assert.doesNotMatch(text, navigation);
  assert.match(text, /Набор закрыт/);
});

await test("addresses of the site lead a reader without a subscription to the own page", async (t) => {
  const open = await site(t);
  for (const path of [
    "/account",
    "/account?tab=notifications",
    "/courses",
    "/courses/library",
    "/courses/library?filter=received",
    "/courses/live",
    "/courses/announcements",
    "/courses/" + course,
    "/courses/" + course + "/navigation",
    "/club/navigation",
    "/club/collections/" + course,
  ]) {
    const reply = await open(path);
    assert.equal(reply.status, 303, path);
    assert.equal(reply.headers.get("location"), "/", path);
  }
  const moved = await open("/courses/" + course + "/lessons/" + lesson);
  assert.equal(moved.headers.get("location"), "/lessons/" + lesson);
  const refused = await open("/lessons/" + closed);
  assert.equal(refused.status, 403);
  const page = await refused.text();
  assert.match(page, /Материал открыт по подписке.*href="\/club"/s);
  assert.doesNotMatch(page, navigation);
  // The subscription would not open this one, so it is not offered.
  const apart = await (await open("/lessons/" + expired)).text();
  assert.match(apart, /Нужен доступ к курсу/);
  assert.doesNotMatch(apart, /подписк/i);
});

await test("a received material opens alone from the reader's page", async (t) => {
  const open = await site(t);
  const own = await (await open("/lessons/" + lesson)).text();
  assert.match(own, /<article class="lpad alone" data-visit>/);
  assert.match(own, /<a class="ab" href="\/">.*?Назад/s);
  assert.match(own, /Скопировать для агента/);
  // The link inside leads to a material that is not theirs.
  assert.doesNotMatch(own, /Дальше|data-delivered/);
  assert.doesNotMatch(own, navigation);
});

await test("a subscriber keeps the site, and so does everyone while rights cannot be read", async (t) => {
  const member = await site(t, {
    cabinet: { ...cabinet, club: { ...cabinet.club, lifetime: true } },
  });
  const page = await (await member("/lessons/" + lesson)).text();
  assert.match(page, /<nav class="side"/);
  assert.equal((await member("/account")).status, 200);
  const outage = await site(t, { cabinet: null });
  assert.match(await (await outage("/account")).text(), /<nav class="side"/);
  assert.match(
    await (await outage("/lessons/" + lesson)).text(),
    /<nav class="side"/,
  );
});

await test("a buyer of a separate community links Telegram without the rest of the cabinet", async (t) => {
  const open = await site(t);
  const reply = await open("/account?connect=telegram");
  assert.equal(reply.status, 200);
  const page = await reply.text();
  assert.match(page, /id="telegram-link"/);
  assert.match(page, /class="cbar"[^]*href="\/"/);
  assert.doesNotMatch(
    page,
    /<nav class="(?:side|nav|gnav)"|class="section-tabs"/,
  );
  assert.doesNotMatch(
    page,
    /Мой доступ|Мои покупки|data-open-sheet="notifications"/,
  );
});

await test("an ended subscription is offered again on the reader's page", async (t) => {
  const open = await site(t, {
    cabinet: {
      ...cabinet,
      club: { expires: null, previous: "2025-03-10T10:00:00.000Z" },
    },
  });
  const page = await (await open("/")).text();
  assert.match(page, /Клуб закончился.*href="\/club">Продлить/s);
  assert.doesNotMatch(page, navigation);
});

await test("a guest sees the subscription without the sections of the site", async (t) => {
  const open = await site(t);
  const page = await (await open("/club", {})).text();
  assert.doesNotMatch(page, /<nav class="(?:side|nav|gnav)"/);
  assert.match(page, /href="\/account\?returnTo=%2Fclub"/);
});
