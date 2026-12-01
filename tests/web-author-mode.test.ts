import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const course = "00000000-0000-4000-8000-000000000066";
const lesson = "00000000-0000-4000-8000-000000000067";
const block = "00000000-0000-4000-8000-000000000068";
const route = "/courses/" + course + "/lessons/" + lesson;

await test("author edits and previews an unpublished lesson in its programme; the direct draft route requires author rights", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses")
      return json(res, 200, {
        course: {
          id: course,
          title: "Практикум",
          version: 2,
          published: null,
          entries: [{ id: block, materialId: lesson }],
        },
        materials: [
          {
            id: lesson,
            title: "Свет в кадре",
            version: 2,
            released: null,
            generation: 0,
            open: false,
          },
        ],
      });
    if (req.url === "/api/v1/author")
      return json(res, 200, {
        accountId: course,
        email: "author@example.test",
        role: "author",
      });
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
    assert.match(
      html,
      mode === "edit" ? /режим правки/ : /Режим автора[\s\S]*Как ученик/,
    );
    assert.match(html, /<blockquote[^>]*>Свет сбоку<\/blockquote>/);
    assert.equal(html.includes("Сохранить блок"), mode === "edit");
    if (mode === "edit") {
      // The lesson stays in its programme: the module, the way back and the preview.
      assert.ok(html.includes('href="/courses/' + course + '"'));
      assert.ok(html.includes('href="' + route + '?preview=1"'));
      assert.ok(html.includes('data-lesson-module="' + lesson + '"'));
    } else {
      assert.match(html, /class="lpad"/);
      assert.match(html, /id="programme-sheet"/);
      assert.ok(html.includes('href="/courses/' + course + '?preview=1"'));
      assert.ok(html.includes('href="' + route + '?preview=1"'));
      assert.ok(!html.includes('src="/learning.js"'));
    }
    const denied = await fetch(path);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /Свет сбоку/);
  }
  const programme = await (
    await fetch(web.url + "/courses/" + course + "?preview=1", {
      headers: { cookie: "author=1" },
    })
  ).text();
  assert.match(programme, /class="prog"/);
  assert.ok(programme.includes('href="' + route + '?preview=1"'));
  assert.equal((await fetch(web.url + route)).status, 404);
  const editor = await (
    await fetch(web.url + "/courses/" + course, {
      headers: { cookie: "author=1" },
    })
  ).text();
  // Every editing operation of the programme keeps its control.
  for (const control of [
    'data-list="root"',
    'data-material="' + lesson + '"',
    'draggable="true"',
    "data-handle",
    'data-cover="light"',
    'id="rename-programme"',
    'id="add-module"',
    'id="add-lesson"',
    'id="new-lesson"',
    'id="publish-programme"',
    'id="publish-lessons"',
    "data-release",
    "data-optional",
    "data-move",
  ])
    assert.ok(editor.includes(control), control);
  assert.match(editor, /Черновик/);
});

await test("an unpublished cover counts as one change of the programme", async (t) => {
  let coverChanged = true;
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses")
      return json(res, 200, {
        course: {
          id: course,
          title: "Практикум",
          version: 2,
          published: [],
          entries: [],
          cover: "free",
          coverChanged,
        },
        materials: [],
      });
    return json(
      res,
      req.url === "/api/v1/author" ? 200 : 404,
      req.url === "/api/v1/author"
        ? { accountId: course, email: "author@example.test", role: "author" }
        : { error: "not_found" },
    );
  });
  t.after(web.close);
  const editor = async () =>
    (
      await fetch(web.url + "/courses/" + course, {
        headers: { cookie: "author=1" },
      })
    ).text();
  assert.match(await editor(), /1 изменение · черновик/);
  coverChanged = false;
  assert.match(await editor(), /всё опубликовано/);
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
    assert.match(
      await response.text(),
      /<ul[^>]*><li><strong>Голос<\/strong><\/li><li><em>Музыка<\/em><\/li><\/ul><p[^>]*>Тише &lt; фона<\/p>/,
    );
  }
});

await test("draft preview and published reader share step contents and stable glossary anchors", async (t) => {
  const bodies = [
    { kind: "text", style: "step", text: "Начать" },
    {
      kind: "text",
      style: "markdown",
      text: "## term-light\n\n## Свет\n\n> [!tip]-\n> Содержимое подсказки",
    },
    {
      kind: "text",
      style: "markdown",
      text: "## Определение {#term-light}\n\n## Свет\n\n[К определению](#term-light)",
    },
    { kind: "video", text: "Запись" },
    { kind: "text", style: "step", text: "Закончить" },
  ];
  const material = {
    id: lesson,
    title: "Свет",
    blocks: bodies.map((body) => ({
      id: crypto.randomUUID(),
      version: 1,
      alternatives: [],
      body,
    })),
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
  for (const [path, preview] of [
    [`/author/materials/${lesson}?preview=1`, true],
    [`/lessons/${lesson}`, false],
  ] as const) {
    const response = await fetch(web.url + path);
    assert.equal(response.status, 200);
    const html = await response.text();
    const first = html.split('<details class="lesson-step"')[1]!;
    assert.match(first, /<summary>Начать<\/summary>/);
    assert.match(first, /id="term-light-1">term-light</);
    assert.match(first, /id="term-light">Определение</);
    assert.match(first, /id="свет-1">Свет</);
    assert.match(
      first,
      /<summary>tip<\/summary>\s*<p(?: [^>]*)?>Содержимое подсказки<\/p>/,
    );
    assert.equal(html.match(/id="term-light"/g)?.length, 1);
    assert.equal(first.includes("data-draft-player="), preview);
    assert.match(first, /<\/details>$/);
  }
});
