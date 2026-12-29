import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { offerInput } from "../packages/contracts/commerce.js";
import test from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("a club member can open first or explicitly buy lifetime access from the list, link and old order", async (t) => {
  const course = randomUUID(),
    id = randomUUID(),
    order = randomUUID();
  const sale = {
    id,
    title: "Ритм",
    amount: 15000,
    currency: "RUB",
    parts: [{ kind: "course", title: "Ритм", id: course, days: null }],
    methods: ["test"],
    openCourse: course,
    lifetimePurchase: true,
  };
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url === "/api/v1/commerce/orders?enrollment=1"
        ? [
            {
              ...sale,
              id: order,
              offer: id,
              state: "awaiting",
              paid: false,
              issued: false,
              payments: 0,
            },
          ]
        : { offers: [sale], methods: ["test"] },
    ),
  );
  t.after(web.close);
  for (const path of ["/offers", "/offers/" + id, "/orders/" + order]) {
    const response = await fetch(web.url + path, { redirect: "manual" });
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(
      html.includes('href="/courses/' + course + '?published=1"'),
      path,
    );
    assert.match(html, /Открыть курс[\s\S]*Купить навсегда/);
    if (path !== "/offers") {
      assert.ok(html.includes('name="lifetimePurchase" value="true"'));
      assert.match(html, /по клубу/);
      assert.match(html, /после окончания членства/);
      assert.ok(
        html.includes(
          path.startsWith("/orders")
            ? 'data-order="' + order + '"'
            : 'data-offer="' + id + '"',
        ),
      );
    }
  }
});

await test("a personal link for good says how the courses are open now, and a closed one stops the sale", async (t) => {
  const [first, second, id, order] = [1, 2, 3, 4].map(() => randomUUID()) as [
    string,
    string,
    string,
    string,
  ];
  const part = (course: string, title: string) => ({
    kind: "course",
    title,
    id: course,
    days: null,
  });
  const basis = (course: string, kind: string) => ({ id: course, basis: kind });
  const sale = {
    id,
    title: "Ритм",
    amount: 15000,
    currency: "RUB",
    parts: [part(first, "Ритм")],
    methods: ["test"],
    openCourse: first,
    lifetimePurchase: true,
    existingCourses: [basis(first, "direct")],
  };
  const pair = {
    ...sale,
    parts: [part(first, "Ритм"), part(second, "Тон")],
    existingCourses: [basis(first, "club"), basis(second, "lifetime")],
  };
  let item: object = sale;
  let answer: object = {};
  let row: object = {};
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url === "/api/v1/commerce/orders?enrollment=1"
        ? [
            {
              ...item,
              id: order,
              offer: id,
              state: "awaiting",
              paid: false,
              issued: false,
              payments: 0,
              ...row,
            },
          ]
        : {
            offers: [item],
            methods: ["test"],
            link: { state: "open" },
            ...answer,
          },
    ),
  );
  t.after(web.close);
  const page = async (path: string) =>
    (await fetch(web.url + path, { redirect: "manual" })).text();
  for (const path of ["/offers/" + id, "/orders/" + order]) {
    item = sale;
    const one = await page(path);
    assert.match(one, /Курс уже открыт тебе на срок/);
    assert.doesNotMatch(one, /клуб|членств|по отдельному праву/);
    assert.match(one, /Купить навсегда/);
    item = pair;
    const several = await page(path);
    assert.match(several, /Ритм<[\s\S]*открыт по клубу/);
    assert.match(several, /Тон<[\s\S]*открыт навсегда/);
    assert.match(several, /name="lifetimePurchase" value="true"/);
  }

  item = sale;
  row = { link: { state: "disabled" }, saleClosed: true, methods: [] };
  const closed = await page("/orders/" + order);
  assert.match(closed, /Ссылка отключена/);
  assert.doesNotMatch(closed, /Курс уже твой|Купить навсегда/);
  row = { state: "unknown" };
  assert.match(await page("/orders/" + order), /Проверяем оплату/);
  // The buyer is back from the bank before its answer: the page waits for it.
  row = { editLocked: true };
  const begun = await page("/orders/" + order + "?return=payment");
  assert.match(begun, /Ждём оплату[\s\S]*Проверить статус/);
  assert.match(begun, /name="lifetimePurchase" value="true"/);
  assert.doesNotMatch(begun, /Купить навсегда/);

  // The server names the course of an owner, whether the offer is still sold or not.
  answer = { openCourse: first };
  const reply = await fetch(web.url + "/offers/" + id, { redirect: "manual" });
  assert.equal(reply.headers.get("location"), `/courses/${first}?published=1`);
});

await test("the author can resume a course sale and choose lifetime purchase per eligible offer", async (t) => {
  const course = randomUUID(),
    id = randomUUID(),
    limited = randomUUID();
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/course-sales")
      return json(res, 200, [
        {
          course,
          title: "Палитра",
          selling: false,
          offers: [
            { id, title: "Ритм", amount: 15000, members: false },
            { id: limited, title: "На месяц", amount: 3000, members: null },
          ],
        },
      ]);
    if (req.url === "/api/v1/commerce/payments") return json(res, 200, []);
    return json(res, 200, { offers: [], methods: [] });
  });
  t.after(web.close);
  const overview = await (await fetch(web.url + "/author/payments")).text();
  assert.ok(!overview.includes("data-member-sale"));
  assert.ok(overview.includes('href="/author/payments?courses=1"'));
  const html = await (
    await fetch(web.url + "/author/payments?courses=1")
  ).text();
  assert.ok(html.includes('data-course-sale="' + course + '"'));
  assert.ok(html.includes('data-member-sale="' + id + '"'));
  assert.ok(!html.includes('data-member-sale="' + limited + '"'));
  assert.match(html, /Возобновить продажу/);
  assert.match(html, /Разрешить покупку навсегда/);
});

await test("offers identify one community regardless of UUID case", () => {
  const id = "abc123de-3456-4567-89ab-cdef12345678";
  const group = {
    kind: "community",
    title: "Группа",
    id: id.toUpperCase(),
    days: null,
  };
  const input = { title: "Группа", amount: 1000, parts: [group] };
  assert.equal(offerInput.parse(input).parts[0]?.id, id);
  assert.equal(
    offerInput.safeParse({ ...input, parts: [group, { ...group, id }] })
      .success,
    false,
  );
});

await test("new course offers default to lifetime and the group inherits the course term", () => {
  const course = { kind: "course", title: "Ритм", id: randomUUID() };
  const group = { kind: "community", title: "Группа", id: randomUUID() };
  const input = { title: "Ритм", amount: 1000, parts: [course, group] };
  assert.deepEqual(
    offerInput.parse(input).parts.map((p) => p.days),
    [null, null],
  );
  assert.deepEqual(
    offerInput
      .parse({ ...input, parts: [group, { ...course, days: 10 }] })
      .parts.map((p) => p.days),
    [10, 10],
  );
});

await test("the author course sales API accepts delegated reads and writes without a browser session", async (t) => {
  const token = "Bearer " + "a".repeat(43);
  const web = await startWebFixture((req, res) =>
    json(
      res,
      req.headers.authorization === token && !req.headers.cookie ? 200 : 401,
      {},
    ),
  );
  t.after(web.close);
  const path = web.url + "/api/v1/commerce/course-sales";
  const headers = { authorization: token, "content-type": "application/json" };
  const body = JSON.stringify({ course: randomUUID(), selling: true });
  assert.equal((await fetch(path, { headers })).status, 200);
  assert.equal(
    (await fetch(path, { headers, method: "POST", body })).status,
    200,
  );
  assert.equal(
    (
      await fetch(path, {
        headers: {
          "content-type": "application/json",
          cookie: "example=author",
        },
        method: "POST",
        body,
      })
    ).status,
    403,
  );
});

await test("before paying for a partly owned bundle, the buyer sees which course is already theirs", async (t) => {
  const id = randomUUID(),
    course = randomUUID();
  const sale = {
    id,
    title: "Два курса",
    amount: 15000,
    currency: "RUB",
    parts: [
      { kind: "course", title: "Ритм", id: course, days: null },
      { kind: "course", title: "Палитра", id: randomUUID(), days: null },
    ],
    methods: ["test"],
    existingCourses: [{ id: course, basis: "lifetime" }],
  };
  const buyer = {
    email: null,
    author: false,
    club: { expires: null, previous: null },
    mine: 0,
    lives: false,
    navigator: false,
    courses: [],
  };
  const web = await startWebFixture((req, res) =>
    req.url === "/api/v1/courses/cabinet"
      ? json(res, 200, buyer)
      : json(res, 200, { offers: [sale], methods: ["test"] }),
  );
  t.after(web.close);
  const html = await (
    await fetch(web.url + "/offers/" + id, {
      headers: { cookie: "session=buyer" },
    })
  ).text();
  assert.ok(html.includes("«Ритм» уже доступен навсегда."));
  assert.ok(html.includes('data-offer="' + id + '"'));
});
