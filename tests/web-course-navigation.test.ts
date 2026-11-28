import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("a lesson in a course links back to its published programme", async (t) => {
  const course = "00000000-0000-4000-8000-000000000045";
  const material = "00000000-0000-4000-8000-000000000046";
  const path = "/courses/" + course + "/lessons/" + material;
  const web = await startWebFixture((req, res) => {
    assert.equal(req.url, "/api/v1" + path);
    return json(res, 200, {
      material: { id: material, title: "Свет", blocks: [] },
      author: false,
      completed: null,
    });
  });
  t.after(web.close);
  const response = await fetch(web.url + path);
  assert.equal(response.status, 200);
  const html = await response.text();
  const dock = html.match(
    /<nav[^>]+aria-label="Нижняя навигация курса"[^>]*>(.*?)<\/nav>/s,
  )?.[1];
  assert.ok(dock);
  assert.ok(dock.includes('href="/courses/' + course + '?published=1"'));
});
