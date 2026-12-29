import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("a lesson in a course links back to its published programme", async (t) => {
  const course = "00000000-0000-4000-8000-000000000045";
  const material = "00000000-0000-4000-8000-000000000046";
  const path = "/courses/" + course + "/lessons/" + material;
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: null,
        author: false,
        club: { lifetime: true, expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    assert.equal(req.url, "/api/v1" + path);
    return json(res, 200, {
      material: { id: material, title: "Свет", blocks: [] },
      author: false,
      completed: null,
    });
  });
  t.after(web.close);
  const response = await fetch(web.url + path, {
    headers: { cookie: "session=member" },
  });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('href="/courses/' + course + '?published=1"'));
});

await test("checkout leads back to a course only when the buyer can open it", async (t) => {
  const course = "00000000-0000-4000-8000-000000000045";
  const offer = "00000000-0000-4000-8000-000000000047";
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      methods: ["test"],
      offers: [
        {
          id: offer,
          title: "Практикум",
          amount: 36000,
          currency: "RUB",
          methods: ["test"],
          parts: [{ kind: "course", title: "Свет", id: course, days: null }],
        },
      ],
    }),
  );
  t.after(web.close);
  const response = await fetch(web.url + "/offers/" + offer);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /class="cbar">[^]*?href="\/offers"/);
  assert.ok(!html.includes(`href="/courses/${course}`));
});

await test("offer and order name each programme once and link to it once it is open", async (t) => {
  const id = "00000000-0000-4000-8000-000000000047";
  const parts = ["Свет", "Цвет"].map((title, i) => ({
    kind: "course",
    title,
    id: "00000000-0000-4000-8000-00000000004" + i,
    days: null,
  }));
  const offer = {
    id,
    title: "Практикум",
    amount: 36000,
    currency: "RUB",
    methods: ["test"],
    parts,
  };
  let issued = false;
  let openCourse: string | undefined;
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url?.endsWith("/orders?enrollment=1")
        ? [
            {
              ...offer,
              paid: issued,
              issued,
              payments: Number(issued),
              state: issued ? "issued" : "awaiting",
              openCourse,
            },
          ]
        : { methods: ["test"], offers: [{ ...offer, openCourse }] },
    ),
  );
  t.after(web.close);
  async function checkProgrammes(path: string) {
    const response = await fetch(web.url + path + id, {
      redirect: "manual",
    });
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const part of parts) {
      const where = `${path} ${part.title} (issued=${issued})`;
      const names = html.split(`<span class="rtitle">${part.title}</span>`);
      assert.equal(names.length - 1, 1, where);
      // Before the purchase the page of the course is closed, so its name is only a name.
      const links = html.split(
        `<a class="row" href="/courses/${part.id}?published=1">`,
      );
      assert.equal(links.length - 1, issued || openCourse ? 1 : 0, where);
    }
  }
  for (const hasAccess of [false, true]) {
    parts.reverse();
    openCourse = hasAccess ? parts[0]?.id : undefined;
    issued = false;
    await checkProgrammes("/offers/");
    await checkProgrammes("/orders/");
    issued = true;
    await checkProgrammes("/orders/");
  }
  parts.pop();
  const single = await fetch(web.url + "/orders/" + id);
  const html = await single.text();
  assert.ok(html.includes("/courses/" + parts[0]?.id + "?published=1"));
});
