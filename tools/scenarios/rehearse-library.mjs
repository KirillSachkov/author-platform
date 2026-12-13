import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// One fixed map, scoped to the two publications of the disposable migration.
export async function rehearseLibrary({
  operation,
  origin,
  author,
  courseId,
  materialId,
  extra,
}) {
  const post = async (path, action, fields = {}) =>
    (await operation(path, { action, ...fields }, author)).json();
  const material = (action, fields) =>
    post("materials", action, { materialId, ...fields });
  const guide = (action, fields) => post("courses/club/guides", action, fields);
  const title = "Практика света";
  const files = new Map([
    ["Дневник.txt", Buffer.from("Время и направление тени\n")],
    [
      "Рассвет.webm",
      await readFile(new URL("./recovery.webm", import.meta.url)),
    ],
  ]);
  const sections = [
    {
      title: "Наблюдения",
      steps: [materialId, extra].map((id) => ({ kind: "material", id })),
    },
  ];
  async function apply() {
    const { draft } = await material("read");
    let changed = false;
    for (const [text, bytes] of files) {
      if (
        draft.blocks.some(
          ({ body }) => body.kind === "file" && body.text === text,
        )
      )
        continue;
      const { assetId } = await material("upload", {
        mime: "application/octet-stream",
        data: bytes.toString("base64"),
      });
      await material("append", { body: { kind: "file", text, assetId } });
      changed = true;
    }
    const { publication } = await material("read");
    if (changed)
      await post("courses", "publishLessons", {
        lessons: [{ materialId, version: publication.version }],
      });
    await guide("categorize", { ids: [materialId], category: "Оптика" });
    await guide("categorize", { ids: [extra], category: "Практикум" });
    if (!(await guide("list")).guides.length) {
      const { id, version } = await guide("create", {
        kind: "collection",
        title,
      });
      const saved = await guide("save", {
        id,
        version,
        draft: { title, sections },
      });
      await guide("publish", { id, version: saved.version });
    }
    const { guides } = await guide("list");
    assert.equal(guides.length, 1);
    assert.deepEqual(guides[0].published, { title, sections });
    const saved = await material("read");
    const attachments = saved.draft.blocks.filter(
      (b) => b.body.kind === "file",
    );
    assert.deepEqual(
      attachments.map((b) => b.body.text),
      [...files.keys()],
    );
    const { course, materials } = await post("courses", "read", { courseId });
    const ids = materials.map((m) => m.id).sort();
    assert.deepEqual(ids, [materialId, extra].sort());
    assert.equal(course.published.length, 1);
    const lessons = course.published[0].lessons;
    assert.deepEqual(
      lessons.map((l) => l.materialId),
      [materialId],
    );
    return {
      ids,
      lessons,
      guide: guides[0].id,
      version: saved.publication.version,
      assets: attachments.map((b) => b.body.assetId),
    };
  }
  const first = await apply();
  assert.deepEqual(await apply(), first);
  async function editor(path) {
    const page = await fetch(origin + "/author/" + path, {
      headers: { cookie: author },
    });
    assert.equal(page.status, 200);
    return page.text();
  }
  const collection = await editor("guides/" + first.guide);
  assert.ok(collection.includes(`name="title" value="${title}"`));
  const draft = collection.match(/<template data-draft>([^<]+)<\/template>/);
  assert.ok(draft);
  const editorSections = JSON.parse(draft[1].replaceAll("&quot;", '"'));
  assert.deepEqual(editorSections, sections);
  const editorTopics = [];
  for (const { id } of editorSections[0].steps) {
    const html = await editor("materials/" + id);
    const selected = [
      ...html.matchAll(
        /data-topic="([^"]+)" data-material="([^"]+)" aria-pressed="true"/g,
      ),
    ];
    assert.equal(selected.length, 1);
    assert.equal(selected[0][2], id);
    editorTopics.push(selected[0][1]);
  }
  assert.deepEqual(editorTopics, ["Оптика", "Практикум"]);
  const html = await editor("courses/" + courseId);
  assert.ok(
    html.includes("/lessons/" + materialId) &&
      !html.includes("/lessons/" + extra),
  );

  const checksums = {};
  async function verify(session, allowed) {
    for (const [index, bytes] of [...files.values()].entries()) {
      const path =
        "/api/v1/lessons/" + materialId + "/assets/" + first.assets[index];
      const response = await fetch(origin + path, {
        headers: { cookie: session },
      });
      assert.equal(response.status, allowed ? 200 : 403);
      if (allowed) {
        const actual = Buffer.from(await response.arrayBuffer());
        assert.deepEqual(actual, bytes);
        checksums[[...files.keys()][index]] = createHash("sha256")
          .update(actual)
          .digest("hex");
      }
    }
    const { cards } = await (
      await operation(
        "courses/knowledge?q=" + encodeURIComponent("СВЕТ"),
        undefined,
        session,
      )
    ).json();
    assert.deepEqual(
      cards.map((c) => c.id),
      allowed ? [materialId] : [],
    );
    if (allowed) {
      assert.equal(cards[0].fact.topic, "Оптика");
      assert.equal(cards[0].fact.kind, "text");
      assert.equal(cards[0].open, false);
    }
  }
  return {
    verify,
    checksums,
    editorTopics,
    attachments: first.assets.length,
    copiesAfterReplay: first.lessons.length,
  };
}
