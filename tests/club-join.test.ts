import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { clubId } from "../packages/contracts/club-id.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

const month = "11111111-1111-4111-8111-111111111111";
const year = "22222222-2222-4222-8222-222222222222";
const course = "33333333-3333-4333-8333-333333333333";
const plan = (id: string, months: number, recurring: boolean) => ({
  id,
  title: "Клуб",
  amount: months * 100000,
  currency: "RUB",
  parts: [
    { kind: "club", id: clubId, title: "Клуб", days: null, months, recurring },
  ],
  methods: ["tbank"],
});
async function site(
  t: TestContext,
  options: {
    mode?: string;
    club?: Record<string, unknown>;
    methods?: string[];
  } = {},
) {
  const { mode = "open", club, methods } = options;
  const web = await startWebFixture((req, res) => {
    const path = new URL(req.url ?? "/", "http://api").pathname;
    if (path === "/api/v1/courses/cabinet")
      return req.headers.cookie
        ? json(res, 200, {
            email: null,
            author: false,
            club: { expires: null, previous: null, ...club },
            mine: 0,
            lives: false,
            navigator: false,
            courses: [],
          })
        : json(res, 401, {});
    if (path.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, {
        offers: [
          plan(year, 12, false),
          plan(month, 1, true),
          {
            ...plan(course, 1, false),
            parts: [{ kind: "course", id: course, title: "Свет", days: null }],
          },
        ]
          .filter((o) => path.endsWith("/offers") || path.endsWith(o.id))
          .map((o) => (methods ? { ...o, methods } : o)),
        methods: ["tbank"],
        enrollment: { revision: 4, mode, waiting: false },
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  return (path: string, signedIn = false) =>
    fetch(web.url + path, {
      redirect: "manual",
      ...(signedIn ? { headers: { cookie: "session=buyer" } } : {}),
    });
}

await test("a guest compares the club terms on one public page and shares it with a description", async (t) => {
  const open = await site(t);
  const reply = await open("/join?source=first_video");
  assert.equal(reply.status, 200);
  const html = await reply.text();
  assert.ok(html.indexOf(month) < html.indexOf(year), "shortest term first");
  assert.ok(!html.includes(course), "only the club is sold here");
  assert.match(html, /1\s000\s₽/);
  assert.match(html, /name="source" value="first_video"/);
  assert.match(html, /og:description/);
  assert.match(html, /С автопродлением/);
});

await test("choosing a term leads to its checkout and keeps the source through the sign-in", async (t) => {
  const open = await site(t);
  const checkout = `/offers/${year}?source=first_video`;
  const query = `/join?offer=${year}&source=first_video`;
  const guest = await open(query);
  assert.equal(guest.status, 303);
  assert.equal(
    guest.headers.get("location"),
    "/account?returnTo=" + encodeURIComponent(checkout),
  );
  assert.equal((await open(query, true)).headers.get("location"), checkout);
  const page = await (await open(checkout, true)).text();
  assert.match(page, /data-back href="\/join\?source=first_video"/);
});

await test("a replaced, foreign or malformed choice never leaves the page of the club", async (t) => {
  const open = await site(t);
  for (const offer of [course, "https://example.test", month.slice(1)]) {
    const reply = await open("/join?offer=" + encodeURIComponent(offer), true);
    assert.equal(reply.status, 200);
    assert.match(await reply.text(), /Тариф изменился/);
  }
  const html = await (await open('/join?source="><script>')).text();
  assert.doesNotMatch(html, /name="source"/);
});

await test("an existing member is sent to the subscription or the club itself", async (t) => {
  const limited = await site(t, { club: { expires: "2099-01-01T00:00:00Z" } });
  assert.equal((await limited("/join", true)).headers.get("location"), "/club");
  const lifetime = await site(t, { club: { lifetime: true } });
  assert.equal((await lifetime("/join", true)).headers.get("location"), "/");
});

await test("closed enrollment offers no payment, the waiting list returns a guest to the club page", async (t) => {
  const closed = await site(t, { mode: "closed" });
  const page = await (await closed("/join?offer=" + month, true)).text();
  assert.match(page, /Набор закрыт/);
  assert.doesNotMatch(page, /<p>Доступ открывается/);
  assert.doesNotMatch(page, /name="offer"|Тариф изменился/);
  const waiting = await site(t, { mode: "waitlist" });
  const guest = await (await waiting("/join?source=first_video")).text();
  assert.ok(
    guest.includes(
      "/account?returnTo=" + encodeURIComponent("/join?source=first_video"),
    ),
  );
  assert.match(
    await (await waiting("/join", true)).text(),
    /data-club-waitlist="join" data-revision="4"/,
  );
});

await test("terms without a payment method are not offered", async (t) => {
  const open = await site(t, { methods: [] });
  const html = await (await open("/join")).text();
  assert.match(html, /Оплата пока недоступна/);
  assert.doesNotMatch(html, /name="offer"/);
});

await test("the sign-in returns to the page of the club and nowhere outside it", async () => {
  const { commerceDestination } = await import("../apps/web/entry-route.js");
  for (const route of ["/join", "/join?source=first_video"])
    assert.equal(commerceDestination(route), route);
  for (const route of ["/join/x", "/join?offer=1", "//join", "/join#a"])
    assert.equal(commerceDestination(route), undefined);
});

await test("the paid club order shows the term, the community steps and one way forward", async (t) => {
  const order = "44444444-4444-4444-8444-444444444444";
  let community = 200;
  const web = await startWebFixture((req, res) => {
    const path = new URL(req.url ?? "/", "http://api").pathname;
    if (path === "/api/v1/commerce/orders")
      return json(res, 200, [
        {
          ...plan(month, 1, false),
          id: order,
          offer: month,
          paid: true,
          issued: true,
          payments: 1,
          state: "issued",
        },
      ]);
    if (path === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: null,
        author: false,
        club: { expires: "2099-03-10T12:00:00Z", previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    if (path === "/api/v1/community/club")
      return json(res, community, {
        linked: true,
        introduction: null,
        rows: [{ id: year, title: "Клуб", kind: "group", state: "outside" }],
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  const load = async () =>
    (
      await fetch(web.url + `/orders/${order}?return=payment`, {
        headers: { cookie: "session=buyer" },
      })
    ).text();
  const html = await load();
  assert.match(html, /Ты в клубе/);
  assert.match(html, /Доступ до 10 марта 2099/);
  assert.ok(html.includes(`data-invite="${year}"`));
  assert.match(html, /src="\/community\.js"/);
  assert.equal(html.match(/class="v4"/g)?.length, 1);
  community = 503;
  // The browser asks again for the steps, the page itself stays.
  assert.match(await load(), /Ты в клубе.*data-community="club">/s);
});
