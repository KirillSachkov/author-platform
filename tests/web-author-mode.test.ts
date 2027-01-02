import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const course = "00000000-0000-4000-8000-000000000066";
const lesson = "00000000-0000-4000-8000-000000000067";
const block = "00000000-0000-4000-8000-000000000068";
const route = "/courses/" + course + "/lessons/" + lesson;
const editor = "/author" + route;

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
      return req.headers.cookie === "author=1"
        ? json(res, 200, {
            accountId: course,
            email: "author@example.test",
            role: "author",
          })
        : json(res, 403, { error: "forbidden" });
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
    const path = web.url + editor + (mode === "preview" ? "?preview=1" : "");
    const moved = await fetch(web.url + route + "?" + mode + "=1", {
      headers: { cookie: "author=1" },
      redirect: "manual",
    });
    assert.equal(moved.status, 303);
    assert.equal(web.url + moved.headers.get("location"), path);
    const response = await fetch(path, { headers: { cookie: "author=1" } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(
      html,
      mode === "edit" ? /data-editor-status/ : /Режим автора[\s\S]*Как ученик/,
    );
    assert.match(html, /<blockquote[^>]*>Свет сбоку<\/blockquote>/);
    assert.equal(html.includes("Сохранить блок"), mode === "edit");
    if (mode === "edit") {
      // The lesson stays in its programme: the module, the way back and the preview.
      assert.ok(html.includes('href="/author/courses/' + course + '"'));
      assert.ok(html.includes('href="' + editor + '?preview=1"'));
      assert.match(
        html,
        /aria-current="page">Правка<\/a><a[^>]*>Как ученик<\/a>/,
      );
      assert.ok(html.includes('data-lesson-module="' + lesson + '"'));
    } else {
      assert.match(html, /class="lpad"/);
      assert.match(html, /id="programme-sheet"/);
      assert.ok(
        html.includes('href="/author/courses/' + course + '?preview=1"'),
      );
      assert.ok(html.includes('href="' + editor + '?preview=1"'));
      assert.ok(!html.includes('src="/learning.js'));
    }
    for (const [cookie, status] of [
      ["", 401],
      ["buyer=1", 403],
    ] as const)
      for (const address of [path, web.url + route + "?" + mode + "=1"]) {
        const denied = await fetch(address, { headers: { cookie } });
        assert.equal(denied.status, address === path ? status : 403);
        assert.doesNotMatch(await denied.text(), /Свет сбоку/);
      }
  }
  const programme = await (
    await fetch(web.url + "/author/courses/" + course + "?preview=1", {
      headers: { cookie: "author=1" },
    })
  ).text();
  assert.match(programme, /id="chapters"/);
  assert.ok(programme.includes('href="' + editor + '?preview=1"'));
  assert.equal((await fetch(web.url + route)).status, 404);
  // A link to a programme that never came out brings its author to the editor.
  const workshop = await (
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
    assert.ok(workshop.includes(control), control);
  assert.match(workshop, /Черновик/);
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
  const workshop = async () =>
    (
      await fetch(web.url + "/author/courses/" + course, {
        headers: { cookie: "author=1" },
      })
    ).text();
  assert.match(await workshop(), /1 изменение · черновик/);
  coverChanged = false;
  assert.match(await workshop(), /всё опубликовано/);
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
    { kind: "image", text: "Обложка", cover: true, assetId: block },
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
    const first = html.split('<div class="lesson-question"')[1]!;
    assert.match(first, /<small>Вы<\/small>Начать<\/span>/);
    assert.match(first, /id="term-light-1">term-light</);
    assert.match(first, /id="term-light">Определение</);
    assert.match(first, /id="свет-1">Свет</);
    assert.match(
      first,
      /<summary>tip<\/summary>\s*<p(?: [^>]*)?>Содержимое подсказки<\/p>/,
    );
    assert.equal(html.match(/id="term-light"/g)?.length, 1);
    assert.equal(first.includes("data-draft-player="), preview);
    const base = preview ? "materials" : "lessons";
    assert.ok(
      first.includes(`src="/api/v1/${base}/${lesson}/assets/${block}"`),
    );
  }
});

await test("editors open to the author only, and a reader's page manages nothing even for its author", async (t) => {
  const material = {
    id: lesson,
    title: "Свет",
    blocks: [
      {
        id: block,
        version: 1,
        body: { kind: "text", style: "paragraph", text: "Свет сбоку" },
        alternatives: [],
      },
    ],
  };
  const signedIn = {
    email: "author@example.test",
    author: true,
    club: { expires: null, previous: null },
    mine: 0,
    lives: false,
    navigator: false,
    courses: [],
  };
  const web = await startWebFixture((req, res) => {
    const author = req.headers.cookie === "author=1";
    if (req.url === "/api/v1/author")
      return author
        ? json(res, 200, {
            accountId: course,
            email: signedIn.email,
            role: "author",
          })
        : json(res, 403, { error: "forbidden" });
    if (req.url === "/api/v1/courses/cabinet")
      return json(res, 200, { ...signedIn, author });
    if (req.url === "/api/v1/courses")
      return json(res, 200, {
        courses: [{ id: course, title: "Невыпущенный курс" }],
        author,
      });
    if (req.url === "/api/v1/lessons/" + lesson)
      return json(res, 200, { material, author, completed: false });
    return json(res, 404, { error: "not_found" });
  });
  t.after(web.close);
  const read = (path: string, cookie: string) =>
    fetch(web.url + path, { headers: { cookie }, redirect: "manual" });
  for (const path of [
    "/author/courses",
    "/author/courses/" + course,
    editor,
    "/author/live",
    "/author/guides",
    "/author/club",
    "/author/announcements/new",
  ]) {
    assert.equal((await read(path, "")).status, 401, path);
    assert.equal((await read(path, "buyer=1")).status, 403, path);
  }
  for (const path of ["/", "/courses", "/lessons/" + lesson])
    for (const cookie of ["author=1", "buyer=1"]) {
      const page = await (await read(path, cookie)).text();
      assert.doesNotMatch(
        page,
        /Редактировать|Невыпущенный курс|create-course|edit=1/,
        path,
      );
      // Only the author has the way to the cabinet: in the header and the side panel.
      assert.equal(
        page.match(/href="\/author/g)?.length ?? 0,
        cookie === "author=1" ? 2 : 0,
        path,
      );
    }
});
