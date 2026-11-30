import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const course = "00000000-0000-4000-8000-000000000066";
const lesson = "00000000-0000-4000-8000-000000000067";
const block = "00000000-0000-4000-8000-000000000068";
const route = "/courses/" + course + "/lessons/" + lesson;

await test("author edits and previews an unpublished lesson in its programme; the direct draft route requires author rights", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/materials" && req.headers.cookie === "author=1")
      return json(res, 200, {
        draft: {
          id: lesson,
          title: "Свет в кадре",
          blocks: [
            {
              id: block,
              version: 1,
              body: { kind: "text", style: "quote", text: "Свет сбоку" },
              alternatives: [],
            },
          ],
        },
        usages: [],
        courses: [{ title: "Практикум", route: "/courses/" + course }],
      });
    if (req.url === "/api/v1/materials")
      return json(res, 403, { error: "forbidden" });
    return json(res, 404, { error: "unpublished" });
  });
  t.after(web.close);
  for (const mode of ["edit", "preview"]) {
    const path = web.url + route + "?" + mode + "=1";
    const response = await fetch(path, { headers: { cookie: "author=1" } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Режим автора/);
    assert.match(html, /<blockquote>Свет сбоку<\/blockquote>/);
    assert.equal(html.includes("Сохранить блок"), mode === "edit");
    const denied = await fetch(path);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /Свет сбоку/);
  }
  assert.equal((await fetch(web.url + route)).status, 404);
});

await test("formatted text keeps the same lists and emphasis in the learner's lesson and the author's draft preview", async (t) => {
  const material = {
    id: lesson,
    title: "Монтаж",
    blocks: [
      {
        id: block,
        version: 1,
        body: {
          kind: "text",
          style: "formatted",
          text: "- **Голос**\n- *Музыка*\n\nТише < фона",
        },
        alternatives: [],
      },
    ],
  };
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url === "/api/v1/materials"
        ? { draft: material, usages: [] }
        : { material, author: false, completed: null },
    ),
  );
  t.after(web.close);
  for (const path of [
    "/author/materials/" + lesson + "?preview=1",
    "/lessons/" + lesson,
  ]) {
    const response = await fetch(web.url + path);
    assert.equal(response.status, 200);
    assert.ok(
      (await response.text()).includes(
        "<ul><li><strong>Голос</strong></li><li><em>Музыка</em></li></ul><p>Тише &lt; фона</p>",
      ),
    );
  }
});
