import assert from "node:assert/strict";
import { test } from "node:test";
import { json, readJson, startWebFixture } from "./web-auth.fixture.js";

await test("the owner sees sources, follows a contact and can correct a manual total only from the site", async (t) => {
  const id = "00000000-0000-4000-8000-000000000128";
  const web = await startWebFixture(async (req, res) => {
    if (req.headers.cookie !== "session=author")
      return json(res, 403, { error: "denied" });
    if (req.url === "/api/v1/events/report")
      return json(res, 200, {
        uniqueStarts: 1,
        materialsDelivered: 1,
        accessIssued: 0,
        lessonOpens: 0,
        programmeOpens: 0,
        offerOpens: 0,
        checkouts: 0,
        refunds: 0,
        repeatPayments: 0,
        orders: [],
        workshops: [],
        cohorts: [],
        bySource: [
          { source: "post", views: null, uniqueStarts: 1, offerOpens: 0 },
        ],
      });
    if (req.url === "/api/v1/events/views")
      return json(res, 200, await readJson(req));
    if (
      req.url === "/api/v1/events/contact?contact=" + id ||
      req.url === "/api/v1/events"
    )
      return json(res, 200, {
        events: [
          {
            type: "bot.entered",
            occurredAt: "2026-01-01T10:00:00Z",
            objects: { contact: id, source: "post" },
          },
        ],
        nextCursor: "1",
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  const headers = { Cookie: "session=author" };
  const report = web.url + "/author/events/report";
  assert.equal((await fetch(report)).status, 403);
  const html = await (await fetch(report, { headers })).text();
  assert.match(html, /post/);
  assert.match(html, /неизвестно/);
  const feed = await (
    await fetch(web.url + "/author/events", { headers })
  ).text();
  assert.ok(feed.includes("/author/events/contact?contact=" + id));
  const contact = await (
    await fetch(web.url + "/author/events/contact?contact=" + id, { headers })
  ).text();
  assert.match(contact, /Вход в бот/);
  const post = (origin: string) =>
    fetch(web.url + "/api/v1/events/views", {
      method: "POST",
      headers: { ...headers, origin, "Content-Type": "application/json" },
      body: JSON.stringify({ source: "post", views: 12 }),
    });
  assert.equal((await post("https://elsewhere.example.test")).status, 403);
  assert.deepEqual(await (await post(web.url)).json(), {
    source: "post",
    views: 12,
  });
});
