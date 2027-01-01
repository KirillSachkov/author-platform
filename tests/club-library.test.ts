import { authorCall } from "../packages/contracts/author-api.js";
import { requiredPermissions } from "../packages/contracts/author-permissions.js";
import { createHash } from "node:crypto";
import {
  overview as memberView,
  verifiedClubBundle,
  prepareClubDelivery,
} from "../apps/server/modules/catalogue/club-library-bundle.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  clubBundle,
  libraryOverview,
  projectClubBundle,
} from "../packages/contracts/club-library.js";

const example = clubBundle.parse(
  JSON.parse(readFileSync("tests/fixtures/club-library.json", "utf8")),
);
// Keep the original v1 bytes as an independent regression check.
const source = structuredClone(example);
delete source.collections;
delete source.guideComponentId;
delete source.introComponentId;
for (const c of source.components) delete c.tags;
await test("only a complete club edition can be imported", () => {
  const bundle = clubBundle.parse(source);
  assert.deepEqual(bundle, source);
  const component = bundle.components[0]!;
  for (const change of [
    { format: 2 },
    { access: "course" },
    { id: "../x" },
    { version: "01.2.0" },
    { title: " " },
    { purpose: "" },
    { public: true },
    { required: [] },
    { components: [] },
  ])
    assert.equal(clubBundle.safeParse({ ...bundle, ...change }).success, false);
  for (const change of [
    { instructions: { ...component.instructions, diagnose: "" } },
    { examples: [] },
    { version: "latest" },
    { files: [] },
    { access: "public" },
  ])
    assert.equal(
      clubBundle.safeParse({
        ...bundle,
        components: [
          { ...component, ...change },
          ...bundle.components.slice(1),
        ],
      }).success,
      false,
    );
});

await test("composition covers every component once and both kinds of links form one DAG", () => {
  const b = clubBundle.parse(source);
  const links = (required: string[], optional: string[]) => ({
    components: [
      { ...b.components[0], required, optional },
      ...b.components.slice(1),
    ],
  });
  for (const change of [
    { optional: ["scale"] },
    { optional: ["chart", "scale", "notes"] },
    { required: [...b.required, "unknown"] },
    { components: [...b.components, b.components[0]] },
    links(["unknown"], []),
    links([], ["agenda", "agenda"]),
    links(["agenda"], ["agenda"]),
    links(["notes"], []),
    links([], ["review"]),
    links(["scale"], []),
  ])
    assert.equal(clubBundle.safeParse({ ...b, ...change }).success, false);
});

const badPaths = [
  "",
  "/tmp/file",
  "../file",
  "dir/../x",
  "dir/./x",
  "d//x",
  "d/",
  "C:/file",
  "a\\b",
  "x:y",
  "a\0b",
  "dir/aux.tar.gz",
  "lPt1",
  "con.txt",
  ".git/config",
  "x.",
  "x ",
  "x~1",
  "é",
  "week/summary.txt",
  "week/SUMMARY.TXT",
  "Week/other",
  "week",
  "week/summary.txt/sub",
];
await test("portable file names must not collide with another file or directory", () => {
  for (const path of badPaths) {
    const b = clubBundle.parse(source);
    b.components[0]!.files[0]!.path = path;
    assert.equal(clubBundle.safeParse(b).success, false, path);
  }
});

await test("size limits count UTF-8 bytes and JSON escaping, strings are lossless", () => {
  for (const data of ["", "a\0b", "\ud800", "я".repeat(65537)]) {
    const b = clubBundle.parse(source);
    b.components[0]!.files[0]!.data = data;
    assert.equal(clubBundle.safeParse(b).success, false);
  }
  const b = clubBundle.parse(source);
  for (const c of b.components) c.files[0]!.data = "\n".repeat(50000);
  assert.equal(clubBundle.safeParse(b).success, false);
});

await test("a standalone component includes transitive requirements and no traces of omitted parts", () => {
  const b = projectClubBundle(source, { componentId: "review", optional: [] });
  assert.deepEqual(b.required, ["notes", "summary", "review"]);
  assert.deepEqual(b.optional, []);
  assert.deepEqual(
    b.components.map((c) => c.id),
    b.required,
  );
  assert.doesNotMatch(
    JSON.stringify(b),
    /agenda|chart|scale|Повестка|Диаграмма|Шкала/,
  );
  assert.deepEqual(clubBundle.parse(b), b);
});

await test("extras require a reachable optional link and bring their own requirements", () => {
  const b = projectClubBundle(source, {
    componentId: "review",
    optional: ["chart"],
  });
  assert.deepEqual(b.optional, ["chart", "scale"]);
  assert.deepEqual(
    b.components.map((c) => c.id),
    ["notes", "summary", "review", "chart", "scale"],
  );
  assert.deepEqual(clubBundle.parse(b), b);
  assert.deepEqual(projectClubBundle(source, { optional: ["chart"] }), source);
  assert.deepEqual(projectClubBundle(source, { optional: [] }).required, [
    "notes",
    "summary",
    "review",
    "agenda",
  ]);
  for (const optional of [
    ["agenda"],
    ["unknown"],
    ["scale"],
    ["notes"],
    ["chart", "chart"],
  ])
    assert.throws(() =>
      projectClubBundle(source, { componentId: "review", optional }),
    );
  assert.throws(() =>
    projectClubBundle(source, { componentId: "missing", optional: [] }),
  );
  assert.throws(() => projectClubBundle(source, { optional: ["notes"] }));
  assert.throws(() =>
    projectClubBundle(source, { optional: [], access: true }),
  );
});

await test("the server verifies all files before projecting and binds exact bytes to the member's selection", () => {
  const choice = { componentId: "review", optional: [] };
  assert.equal(prepareClubDelivery(source, choice, false), null);
  const delivery = prepareClubDelivery(source, choice, true);
  assert.ok(delivery);
  assert.equal(
    delivery.sha256,
    createHash("sha256").update(delivery.body).digest("hex"),
  );
  assert.deepEqual(
    JSON.parse(delivery.body),
    projectClubBundle(source, choice),
  );
  const b = verifiedClubBundle.parse(source);
  b.components.at(-1)!.files[0]!.data += "\n";
  assert.equal(verifiedClubBundle.safeParse(b).success, false);
  assert.throws(() => prepareClubDelivery(b, choice, true));
});

await test("a programme lesson references a club component by two IDs, with a private local note", () => {
  const block = {
    kind: "clubComponent",
    bundleId: "weekly",
    componentId: "review",
    text: "Для обсуждения",
  };
  const append = (body: unknown) =>
    authorCall.safeParse({
      tool: "material_draft",
      command: {
        action: "append",
        materialId: "00000000-0000-4000-8000-000000000001",
        body,
      },
    });
  const valid = append(block);
  assert.ok(valid.success);
  assert.deepEqual(requiredPermissions(valid.data), ["draft"]);
  assert.equal(append({ ...block, bundleId: "../weekly" }).success, false);
  assert.equal(append({ ...block, files: [] }).success, false);
  assert.deepEqual(
    requiredPermissions(
      authorCall.parse({ tool: "club", command: { action: "components" } }),
    ),
    ["read"],
  );
});

import { lessonContent } from "../apps/web/materials-page.js";
import type { Draft } from "../packages/contracts/materials.js";
await test("a lesson shows only a resolved club link and never adds it to ordinary resources", () => {
  const block = {
    id: "ref",
    version: 1,
    alternatives: [],
    body: {
      kind: "clubComponent" as const,
      bundleId: "weekly",
      componentId: "review",
      text: "Закрытое пояснение",
    },
  };
  const lesson: Draft = { id: "lesson", title: "Урок", blocks: [block] };
  assert.equal(lessonContent(lesson, "/"), "");
  const link = {
    bundleId: "weekly",
    componentId: "review",
    title: "Разбор",
    version: "1.0.0",
    bundleTitle: "Неделя",
    bundleVersion: "1.2.0",
  };
  const html = lessonContent(lesson, "/", undefined, {}, "reader", [], [link]);
  assert.match(
    html,
    /href="\/club-library\/set\/weekly\/review\?lesson=lesson&amp;block=ref"/,
  );
  assert.match(html, /Закрытое пояснение/);
  assert.doesNotMatch(html, /data-resource-bundle|Только клуб/);
});

import { learningDestination } from "../apps/web/entry-route.js";
await test("a club request returns from sign-in only to the exact public request path", () => {
  const target = "/club-library/confirm/R-42_x";
  assert.equal(learningDestination(target), target);
  for (const other of [
    "//club-library",
    target + "/file",
    target + "?secret=1",
    target + "#token",
    "/club-library/confirm/..",
  ])
    assert.equal(learningDestination(other), undefined);
});

const overview = {
  summary: "Записать наблюдения",
  diagram: {
    kind: "flow",
    nodes: ["Мысль", "Запись", "Итог"],
    caption: "От мысли к итогу",
  },
  repository: "https://github.com/example/notes",
  website: "https://example.org/notes",
};
await test("optional component overview travels with its projection, old v1 bytes stay identical", () => {
  const bundle = clubBundle.parse(source);
  const review = { components: ["review"] };
  assert.equal(
    prepareClubDelivery(bundle, review, true)?.sha256,
    "9caacfee9a8fd64b094e8dc57cf021f06618c97cdc64bfc0151ed0df4879deb4",
  );
  assert.equal(
    prepareClubDelivery(bundle, { whole: true }, true)?.sha256,
    "7ef23e05a3b7dcde5d0f117634ba72eff4c3dbe205e8d8206600309afa5b903f",
  );
  Object.assign(bundle.components[0]!, { overview });
  const delivery = prepareClubDelivery(bundle, review, true)!;
  assert.deepEqual(delivery.bundle.components[0]!.overview, overview);
  assert.deepEqual(
    libraryOverview.parse(memberView(delivery.bundle)).components[0]!.overview,
    overview,
  );
  assert.doesNotMatch(
    prepareClubDelivery(bundle, { components: ["scale"] }, true)!.body,
    /overview/,
  );
});

await test("member overview is plain text, three bounded labels and public HTTPS links only", () => {
  const b = memberView(clubBundle.parse(source));
  const parse = (value: unknown) =>
    libraryOverview.safeParse({
      ...b,
      components: b.components.map((c) => ({
        ...c,
        overview: value,
      })),
    }).success;
  for (const kind of ["flow", "hub", "layers"]) {
    assert.ok(
      parse({
        summary: "я".repeat(420),
        diagram: {
          kind,
          nodes: ["я".repeat(26), "Два", "Три"],
          caption: "я".repeat(160),
        },
      }),
    );
  }
  for (const summary of [
    " ",
    "x".repeat(421),
    "<img onerror=alert(1)>",
    "\u0000",
  ])
    assert.ok(!parse({ ...overview, summary }));
  for (const patch of [
    { kind: "html" },
    { nodes: ["1", "2"] },
    { nodes: ["1", "2", "3", "4"] },
    { nodes: ["1", "2", "x".repeat(27)] },
    { caption: "x".repeat(161) },
    { svg: "https://example.org/a.svg" },
  ])
    assert.ok(
      !parse({ ...overview, diagram: { ...overview.diagram, ...patch } }),
    );
  for (const url of [
    "http://example.org",
    "https://127.0.0.1",
    "https://[::1]",
    "https://0x7f000001",
    "https://intranet",
    "https://app.local",
    "https://host.internal",
    "https://127.0.0.1.nip.io",
    "https://user:pass@example.org",
    "https://example.org/?id=123",
    "https://example.org/#token",
    "https://example.org/account/private",
    "https://example.org/checkout/123",
    "https://example.org/auth/session",
    "https://example.org/orders/1",
    "https://example.org//auth/session",
    "https://example.org/a.svg",
    "https://example.org/%0a",
    'https://example.org/"onclick=',
    "javascript:alert(1)",
  ]) {
    for (const key of ["website", "repository"])
      assert.ok(!parse({ ...overview, [key]: url }), url);
  }
});

import JSZip from "jszip";
import { clubArchive } from "../apps/server/modules/catalogue/club-archive.js";

await test("ZIP instructions omit personal links without rewriting the verified snapshot", async () => {
  const bundle = structuredClone(example);
  const path = "/offers/00000000-0000-4000-8000-000000000001";
  const url = "https://example.org/offers/guide";
  const review = bundle.components.find((c) => c.id === "review")!;
  review.instructions.setup +=
    " " + path + " https://example.org/doc(v1)?token=private date +%Y/%m/%d";
  review.examples.push("https://example.org/O'Reilly?token=private");
  review.examples.push(
    "[Получить](?delivery=00000000-0000-4000-8000-000000000001) cp src/auth/config.ts dist/auth/config.ts",
  );
  review.examples.push("Сравни https://example.org" + path + " " + url);
  const zip = await JSZip.loadAsync(
    await clubArchive(bundle, { componentId: "review" }),
  );
  const instructions = await zip.file("README.txt")!.async("string");
  assert.ok(!instructions.includes(path));
  assert.ok(!instructions.includes("private"));
  assert.ok(instructions.includes("date +%Y/%m/%d"));
  assert.ok(
    instructions.includes(
      "[Получить]() cp src/auth/config.ts dist/auth/config.ts",
    ),
  );
  assert.ok(instructions.includes(url));
  assert.deepEqual(
    JSON.parse(await zip.file("bundle.json")!.async("string")),
    projectClubBundle(bundle, { components: ["review"] }),
  );
});

await test("component ZIP contains the selected v1 snapshot, readable instructions and verifiable files only", async () => {
  const zip = await JSZip.loadAsync(
    await clubArchive(source, { componentId: "review" }),
    { checkCRC32: true },
  );
  const body = await zip.file("bundle.json")!.async("string");
  const b = verifiedClubBundle.parse(JSON.parse(body));
  assert.deepEqual(
    b.components.map((c) => c.id),
    ["notes", "summary", "review"],
  );
  const instructions = await zip.file("README.txt")!.async("string");
  const review = b.components[2]!;
  assert.ok(
    instructions.startsWith(
      review.title +
        " · " +
        review.id +
        " · " +
        review.version +
        "\n" +
        review.purpose +
        "\nПоручение для агента\n" +
        review.instructions.setup,
    ),
  );
  assert.ok(
    instructions.indexOf(review.instructions.setup) <
      instructions.indexOf(b.components[0]!.instructions.setup),
  );
  assert.equal(
    body,
    prepareClubDelivery(source, { components: ["review"] }, true)?.body,
  );
  const paths = ["bundle.json", "README.txt"];
  for (const c of b.components) {
    for (const text of Object.values(c.instructions))
      assert.ok(instructions.includes(text));
    for (const f of c.files) {
      paths.push("files/" + f.path);
      assert.equal(await zip.file("files/" + f.path)!.async("string"), f.data);
    }
  }
  assert.deepEqual(
    Object.keys(zip.files).sort(),
    [...paths, "SHA256SUMS"].sort(),
  );
  const sums = (await zip.file("SHA256SUMS")!.async("string"))
    .trim()
    .split("\n");
  for (const path of paths) {
    const data = await zip.file(path)!.async("uint8array");
    assert.ok(
      sums.includes(
        createHash("sha256").update(data).digest("hex") + "  " + path,
      ),
    );
  }
  for (const path of ["../out", "week/notes.txt"]) {
    const damaged = clubBundle.parse(source);
    damaged.components.at(-1)!.files[0]!.path = path;
    await assert.rejects(clubArchive(damaged, { componentId: "review" }));
  }
  const damaged = clubBundle.parse(source);
  damaged.components[0]!.files[0]!.data += "!";
  await assert.rejects(clubArchive(damaged, { whole: true }));
});

import { libraryTarget } from "../packages/contracts/club-library.js";
await test("direct download requires exactly one versioned component or explicit whole bundle", () => {
  const key = { id: "weekly", version: "1.2.0" };
  for (const scope of [{ componentId: "review" }, { whole: true }])
    assert.ok(libraryTarget.safeParse({ ...key, ...scope }).success);
  for (const scope of [
    {},
    { whole: false },
    { componentId: "" },
    { componentId: "review", whole: true },
    { components: ["review", "agenda"] },
    { whole: true, optional: [] },
  ])
    assert.ok(!libraryTarget.safeParse({ ...key, ...scope }).success);
});

await test("whole archive keeps bundle title, purpose and original manifest order", async () => {
  const bundle = clubBundle.parse(source);
  const zip = await JSZip.loadAsync(await clubArchive(bundle, { whole: true }));
  const readme = await zip.file("README.txt")!.async("string");
  assert.ok(
    readme.startsWith(
      bundle.title + " · " + bundle.version + "\n" + bundle.purpose + "\n",
    ),
  );
  assert.equal(
    await zip.file("bundle.json")!.async("string"),
    prepareClubDelivery(bundle, { whole: true }, true)?.body,
  );
});

const reading = {
  id: "reading",
  title: "Чтение",
  purpose: "Сверить итоги",
  components: ["review"],
};
const extended = {
  ...clubBundle.parse(source),
  introComponentId: "notes",
  guideComponentId: "agenda",
  collections: [
    reading,
    { ...reading, id: "plots", title: "Графики", components: ["chart"] },
  ],
};
await test("v1 author import accepts bounded collections, required presentation roles and unique resource categories", () => {
  const bundle = structuredClone(extended);
  Object.assign(bundle.components[0]!, {
    tags: ["skill", "tool", "pipeline", "template", "bundle"],
  });
  const accepts = (value: unknown) =>
    authorCall.safeParse({
      tool: "club",
      command: { action: "uploadBundle", bundle: value },
    }).success;
  assert.ok(accepts(bundle));
  assert.deepEqual(verifiedClubBundle.parse(bundle), bundle);
  for (const change of [
    { introComponentId: "scale" },
    { guideComponentId: "missing" },
    { guideComponentId: "notes" },
    { collections: [reading, reading] },
    {
      collections: Array.from({ length: 65 }, (_, i) => ({
        ...reading,
        id: "c" + i,
      })),
    },
    ...[
      { components: [] },
      { components: ["agenda", "agenda"] },
      { components: ["unknown"] },
      { id: "A" },
      { id: "a".repeat(49) },
      { purpose: " " },
      { purpose: "a".repeat(1001) },
      { title: "a".repeat(161) },
    ].map((p) => ({ collections: [{ ...reading, ...p }] })),
  ])
    assert.equal(accepts({ ...bundle, ...change }), false);
  for (const tags of [["skill", "skill"], ["unknown"]]) {
    Object.assign(bundle.components[0]!, { tags });
    assert.equal(accepts(bundle), false);
  }
});

await test("collection projection binds a single list, closes dependencies and removes omitted metadata", () => {
  const bundle = structuredClone(extended);
  Object.assign(bundle.components[0]!, { tags: ["skill", "tool"] });
  const choice = { collectionId: "reading" };
  const selected = projectClubBundle(bundle, choice);
  assert.deepEqual(selected.required, ["notes", "summary", "review"]);
  assert.deepEqual(selected.collections, [reading]);
  assert.equal(selected.introComponentId, "notes");
  assert.deepEqual(memberView(selected).components[0]!.tags, ["skill", "tool"]);
  assert.doesNotMatch(
    JSON.stringify(selected),
    /guideComponentId|agenda|plots|chart|Графики/,
  );
  assert.deepEqual(projectClubBundle(selected, choice), selected);
  assert.deepEqual(projectClubBundle(bundle, { whole: true }), bundle);
  assert.doesNotMatch(
    JSON.stringify(projectClubBundle(bundle, { components: ["scale"] })),
    /reading|plots|introComponentId|guideComponentId/,
  );
  for (const other of [
    { collectionId: "missing" },
    { ...choice, whole: true },
    { ...choice, components: ["notes"] },
  ])
    assert.throws(() => projectClubBundle(bundle, other));
});

import {
  libraryIntent,
  libraryStart,
  memberGet,
} from "../packages/contracts/club-library.js";
await test("collection intent and member reads exclude competing choices", () => {
  const key = { id: "weekly", version: "1.2.0" };
  const choice = { collectionId: "reading" };
  assert.ok(libraryIntent.safeParse({ ...key, ...choice }).success);
  assert.ok(
    !libraryIntent.safeParse({ ...key, ...choice, componentId: "notes" })
      .success,
  );
  for (const extra of [{ whole: true }, { components: ["review"] }]) {
    const mixed = { ...choice, ...extra };
    assert.ok(
      !libraryStart.safeParse({ selectionId: "demo", choice: mixed }).success,
    );
    assert.ok(
      !memberGet.safeParse({ ...key, filesApproved: true, choice: mixed })
        .success,
    );
  }
});

await test("collection ZIP and file requests use the named selection only", async () => {
  const target = { collectionId: "reading" };
  assert.ok(
    libraryTarget.safeParse({ id: "weekly", version: "1.2.0", ...target })
      .success,
  );
  const zip = await JSZip.loadAsync(await clubArchive(extended, target));
  assert.deepEqual(
    JSON.parse(await zip.file("bundle.json")!.async("string")),
    projectClubBundle(extended, target),
  );
  assert.match(await zip.file("README.txt")!.async("string"), /^Чтение/);
  assert.equal(zip.file("files/week/agenda.txt"), null);
  assert.ok(zip.file("files/week/summary.txt"));
});

import { introPart } from "../apps/web/club-library-view.js";
await test("the single same-title legacy component supplies presentation only", () => {
  const bundle = clubBundle.parse(source);
  bundle.components[4]!.title = bundle.title;
  assert.equal(introPart(bundle)?.id, "chart");
  assert.deepEqual(
    projectClubBundle(bundle, { components: ["chart"] }).required,
    ["chart", "scale"],
  );
  bundle.components[0]!.title = bundle.title;
  assert.equal(introPart(bundle), undefined);
  bundle.introComponentId = "review";
  assert.equal(introPart(bundle)?.id, "review");
});

import { skillInfo } from "../apps/server/modules/catalogue/club-library-bundle.js";
await test("only bounded display metadata from SKILL.md reaches the file listing", () => {
  const file = {
    path: "demo/SKILL.md",
    data: "---\nname: Weekly\ndescription: >-\n  Собрать\n  неделю\n---\nPrivate text",
  };
  assert.deepEqual(skillInfo(file), {
    name: "Weekly",
    description: "Собрать неделю",
  });
  for (const field of ["name", "description"]) {
    const data = file.data.replace(
      new RegExp(field + ": [^\\n]+(?:\\n  [^\\n]+)*"),
      field + ': "a\\0b"',
    );
    assert.equal(skillInfo({ ...file, data }), undefined);
  }
  assert.equal(skillInfo({ ...file, path: "README.md" }), undefined);
  assert.equal(
    skillInfo({ ...file, data: "---\nname: [invalid\n---" }),
    undefined,
  );
});

import { resourcesPage } from "../apps/web/resources-page.js";
await test("an edition of the first format stands by kinds without duplicating introduction or guide", () => {
  const bundle = {
    ...example,
    components: example.components.map(
      ({ id, title, version, purpose, required, optional, tags }) => ({
        id,
        title,
        version,
        purpose,
        required,
        optional,
        tags,
      }),
    ),
  };
  const catalogue = {
    bundles: [
      Object.fromEntries(
        Object.entries(bundle).filter(
          ([k]) => k !== "access" && k !== "format",
        ),
      ),
    ],
    bookmarks: ["summary", "agenda"].map((componentId) => ({
      id: bundle.id,
      version: bundle.version,
      componentId,
    })),
  };
  const grid = (group: string, filter = "") =>
    resourcesPage(
      {} as Parameters<typeof resourcesPage>[0],
      new URLSearchParams({ fragment: "results", group, filter }),
      { resources: [] },
      catalogue,
    );
  assert.doesNotMatch(grid("skills"), /weekly\/chart/);
  assert.match(grid("skills"), /weekly\/review/);
  // A saved group URL still matches every tag; the new kind menu lists a card once.
  assert.match(grid("skills"), /weekly\/notes/);
  assert.match(grid("tools"), /weekly\/chart/);
  assert.match(grid("templates"), /weekly\/scale/);
  assert.match(grid("pipelines"), /weekly\/review/);
  assert.doesNotMatch(grid("pipelines"), /weekly\/summary/);
  assert.match(grid("skills,tools"), /weekly\/chart/);
  assert.match(grid("skills,tools"), /weekly\/review/);
  assert.doesNotMatch(grid("sets"), /weekly\/review/);
  const byKind = resourcesPage(
    {} as Parameters<typeof resourcesPage>[0],
    new URLSearchParams({ fragment: "results", kind: "pipeline" }),
    { resources: [] },
    catalogue,
  );
  assert.doesNotMatch(byKind, /weekly\/(?:review|summary)/);
  assert.match(grid(""), /Подборки[\s\S]*collection\/weekly\/1.2.0\/reading/);
  assert.match(grid(""), /href="\/club-library\/set\/weekly"/);
  assert.doesNotMatch(grid(""), /weekly\/(?:summary|agenda)"/);
  assert.match(grid("", "saved"), /weekly\/summary/);
  assert.match(grid("", "saved"), /weekly\/agenda/);
  assert.doesNotMatch(grid("", "saved"), /weekly\/review/);
});

import { clubTask } from "../apps/web/club-task.js";
await test("preview uses the chosen edition and prompt without issuing a command", () => {
  const bundle = memberView(
    projectClubBundle(example, { components: ["review"] }),
  );
  const target = {
    id: bundle.id,
    version: bundle.version,
    componentId: "review",
  };
  const text = clubTask(target, bundle, "Сверь заметки", "https://example.org");
  assert.ok(
    text.includes(
      bundle.components.find((c) => c.id === "review")!.instructions.setup,
    ),
  );
  assert.match(text, /Сверь заметки/);
  assert.doesNotMatch(text, /--selection-id|python3 -I|undefined|chart@/);
  const copy = clubTask(
    target,
    bundle,
    "Сверь заметки",
    "https://example.org",
    { selectionId: "sel_example", expiresAt: "2030-01-01T10:00:00Z" },
  );
  assert.equal(
    text.split("Только если нужны файлы")[0],
    copy.split("Только если нужны файлы")[0],
  );
  assert.match(copy, /--selection-id=sel_example .*--component=review/);
  assert.throws(() =>
    clubTask(
      { ...target, version: "9.9.9" },
      bundle,
      "",
      "https://example.org",
    ),
  );
  assert.throws(() =>
    clubTask(
      { ...target, componentId: "chart" },
      bundle,
      "",
      "https://example.org",
    ),
  );
});

await test("whole prompts distinguish the base of the whole from each component's own options", () => {
  const edition = structuredClone(example);
  edition.components.find((c) => c.id === "chart")!.optional.push("notes");
  edition.components.find((c) => c.id === "review")!.optional.push("notes");
  const target = { id: edition.id, version: edition.version };
  for (const ticket of [
    undefined,
    { selectionId: "sel_example", expiresAt: "2030-01-01T10:00:00Z" },
  ]) {
    const text = clubTask(
      target,
      memberView(edition),
      "",
      "https://example.org",
      ticket,
    );
    assert.match(text, /Основа комплекта – notes, summary, review, agenda/);
    assert.match(text, /chart@.*Нужны – scale.*По выбору – notes/);
    assert.match(text, /review@.*Нужны – summary.*По выбору – chart/);
    assert.match(text, /review@.*уже обязательные по цепочке – notes/);
    assert.doesNotMatch(text, /review@.*По выбору – chart, notes/);
    const collection = { collectionId: "reading" };
    const fixed = clubTask(
      { ...target, ...collection },
      memberView(projectClubBundle(edition, collection)),
      "",
      "https://example.org",
      ticket,
    );
    assert.match(fixed, /summary@.*Нужны – notes/);
    assert.doesNotMatch(fixed, /По выбору|chart@|scale@|agenda@/);
  }
});

await test("required transitive dependencies never appear as optional in preview or clipboard", () => {
  const edition = structuredClone(example);
  const review = edition.components.find((c) => c.id === "review")!;
  review.optional.push("notes");
  review.instructions.setup +=
    " [Получить](?delivery=00000000-0000-4000-8000-000000000001) cp src/auth/config.ts dist/auth/config.ts";
  const bundle = memberView(
    projectClubBundle(edition, { components: ["review"] }),
  );
  for (const ticket of [
    undefined,
    { selectionId: "sel_example", expiresAt: "2030-01-01T10:00:00Z" },
  ]) {
    const text = clubTask(
      { id: bundle.id, version: bundle.version, componentId: "review" },
      bundle,
      "",
      "https://example.org",
      ticket,
    );
    assert.match(text, /Нужны – notes/);
    assert.doesNotMatch(
      text,
      /По выбору – notes|00000000-0000-4000-8000-000000000001/,
    );
    assert.ok(text.includes("cp src/auth/config.ts dist/auth/config.ts"));
  }
});
