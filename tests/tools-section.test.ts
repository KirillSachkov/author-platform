import JSZip from "jszip";
import { clubArchive } from "../apps/server/modules/catalogue/club-archive.js";
import { exampleText } from "../apps/web/tool-text.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import test from "node:test";
import {
  archiveName,
  libraryAuthorCommand,
  libraryCatalogue,
  libraryIntent,
  projectClubBundle,
  type LibraryTarget,
} from "../packages/contracts/club-library.js";
import { resourceFeed } from "../packages/contracts/resources.js";
import {
  overview,
  verifiedClubBundle,
} from "../apps/server/modules/catalogue/club-library-bundle.js";
import {
  mentions,
  personalData,
} from "../apps/server/modules/catalogue/edition-privacy.js";
import { libraryEditor } from "../apps/web/club-library-editor.js";
import { serveLibrary } from "../apps/web/club-library-page.js";
import { clubTask } from "../apps/web/club-task.js";
import { resourcesPage } from "../apps/web/resources-page.js";
import { installChosen } from "../apps/web/tool-composition.js";
import { missingGlyphs } from "../apps/web/tool-icons.js";
import {
  catalogueSearch,
  composition,
  findTools,
  sectionTools,
  showing,
} from "../apps/web/tools.js";

const read = (name: string) =>
  verifiedClubBundle.parse(
    JSON.parse(readFileSync(`tests/fixtures/${name}.json`, "utf8")),
  );
type Edition = ReturnType<typeof read>;
type Cabinet = Parameters<typeof resourcesPage>[0];
const person = (change: Partial<Cabinet> = {}): Cabinet => ({
  email: null,
  author: false,
  club: { lifetime: true, expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
  ...change,
});

const without = <T extends object>(value: T, ...keys: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));
/** The catalogue as the server gives it: no files, no pictures, no instructions. */
function feed(edition: Edition, saved: (string | undefined)[] = []) {
  const { id, version, showcase } = edition;
  const shown = showcase && {
    ...showcase,
    images: showcase.images?.map((image) => without(image, "data")),
  };
  return libraryCatalogue.parse({
    bundles: [
      {
        ...without(edition, "access", "format", "showcase"),
        components: edition.components.map((part) =>
          without(part, "files", "instructions", "examples"),
        ),
        ...(shown ? { showcase: shown } : {}),
      },
    ],
    bookmarks: saved.map((componentId) =>
      componentId ? { id, version, componentId } : { id, version, whole: true },
    ),
  });
}

const resource = (n: number, title: string, type: string) => ({
  id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"),
  title,
  type,
  url: "https://example.org/" + n,
  description: "Короткое описание",
  topics: ["Дизайн"],
  saved: false,
});

/** Opens an address of the library for a reader, with the calls the page makes. */
async function open(
  address: string,
  {
    edition = read("tools-edition"),
    preceding = [] as Edition[],
    saved = [] as (string | undefined)[],
    cabinet = person(),
    status = 200,
  } = {},
) {
  const calls: { path: string; body: unknown }[] = [];
  const page = { status: 200, location: "", html: "" };
  const res = {
    set statusCode(value: number) {
      page.status = value;
    },
    setHeader() {},
    writeHead(value: number, headers: Record<string, string> = {}) {
      page.status = value;
      page.location = headers["Location"] ?? "";
      return res;
    },
    end(html = "") {
      page.html = html;
    },
  };
  const request = (path: string, body?: string) => {
    const sent: unknown = body ? JSON.parse(body) : undefined;
    calls.push({ path, body: sent });
    let reply: unknown;
    if (path.endsWith("/catalogue")) {
      const catalogue = feed(edition, saved);
      catalogue.bundles.unshift(...preceding.flatMap((e) => feed(e).bundles));
      reply = catalogue;
    } else if (path.endsWith("/courses/resources")) reply = { resources: [] };
    else if (path.endsWith("/file")) {
      const { target, path: name } = sent as {
        target: LibraryTarget;
        path: string;
      };
      reply = projectClubBundle(
        edition,
        "componentId" in target
          ? { components: [target.componentId] }
          : { whole: true },
      )
        .components.flatMap((c) => c.files)
        .find((f) => f.path === name);
    } else if (path.endsWith("/files")) {
      const target = sent as LibraryTarget;
      const selected =
        "collectionId" in target
          ? projectClubBundle(edition, { collectionId: target.collectionId })
          : edition;
      reply = {
        bundle: overview(selected),
        files: selected.components.flatMap((c) =>
          c.files.map((file) => without(file, "data")),
        ),
      };
    }
    return Promise.resolve(
      path.endsWith("/catalogue") && status !== 200
        ? Response.json({}, { status })
        : reply
          ? Response.json(reply)
          : Response.json({}, { status: 404 }),
    );
  };
  await serveLibrary(
    res as unknown as ServerResponse,
    new URL(address, "https://example.org"),
    cabinet,
    request,
  );
  return { ...page, calls };
}
const set = "/club-library/set/sample-week/";
const marked =
  /<a[^>]*aria-current="page"[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*(?:<span[^>]*>)?([^<]+)/g;

await test("every name of the contract has a drawing", () => {
  assert.deepEqual(missingGlyphs(), []);
});

await test("the section lists the system and four kinds, and a service part stays out of it", () => {
  const edition = read("tools-edition");
  const raw = {
    resources: [
      resource(1, "Пример правил", "Шаблон"),
      resource(2, "Курс по цвету", "Сайт"),
    ],
  };
  const page = (query = "", cabinet = person(), saved: string[] = []) =>
    resourcesPage(
      cabinet,
      new URLSearchParams(query),
      raw,
      feed(edition, saved),
    );
  const all = page();
  assert.match(all, /<h1 class="h1">Инструменты<\/h1>/);
  const order = [
    'class="tl-sys"',
    ">Пайплайны</h2>",
    ">Скиллы</h2>",
    ">Программы</h2>",
    ">Файлы для агента</h2>",
  ].map((part) => all.indexOf(part));
  assert.ok(!order.includes(-1), String(order));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
  assert.doesNotMatch(all, /start-here|old-table|old-summary/);
  // An ordinary resource stands beside the edition, and an undefined kind is not lost.
  assert.match(all, /Пример правил/);
  assert.match(all, /Курс по цвету/);
  assert.match(all, /Все инструменты[\s\S]{0,80}12/);
  assert.match(all, /href="\/club-library\/mcp"/);
  assert.doesNotMatch(all, /[Нн]абор|[Шш]аблон|[Рр]есурс/);
  assert.match(page("kind=file"), /<h1 class="h1">Файлы для агента<\/h1>/);
  assert.match(page("group=templates"), /Файлы для агента<\/h1>/);
  const mixed = page("group=skills,tools&fragment=results");
  assert.ok(
    mixed.includes("spelling") &&
      mixed.includes("sheet-viewer") &&
      !mixed.includes("agenda-file"),
  );
  const repos = page("source=repo&fragment=results");
  assert.ok(repos.includes("spelling") && !repos.includes("agenda-file"));
  const skills = page("kind=skill&fragment=results");
  assert.doesNotMatch(skills, /agenda-file|sheet-viewer/);
  assert.match(skills, />Отчёт<[\s\S]*>На каждый день</);
  // The author reads the section without a subscription and has no member's tools.
  const author = page(
    "",
    person({ author: true, club: { expires: null, previous: null } }),
  );
  assert.match(author, /class="tl-sys"/);
  assert.match(author, /href="\/author\/resources"/);
  assert.doesNotMatch(author, /href="\/club-library\/mcp"/);
  assert.match(page("filter=saved", person(), ["old-table"]), /Таблица недели/);
  assert.match(page("filter=saved"), /Здесь появится то, что ты сохранишь/);
  assert.match(page("q=%3Cb%3E"), /Ничего не нашлось/);
  assert.doesNotMatch(page("q=%3Cb%3E"), /value="<b>/);
});

await test("a file shown in a system part keeps its address, search, bookmark and delivery without a duplicate shelf", async () => {
  const edition = read("tools-edition");
  edition.showcase!.featured!.catalogue!.push("agenda-file");
  const catalogue = feed(edition, ["agenda-file"]);
  const page = (query = "") =>
    resourcesPage(
      person(),
      new URLSearchParams(query),
      { resources: [] },
      catalogue,
    );
  const all = page();
  assert.ok(!all.includes("agenda-file"));
  assert.doesNotMatch(all, /kind=file|Файлы для агента/);
  assert.match(all, /Все инструменты[\s\S]{0,80}10/);
  assert.match(all, /Закладки[\s\S]{0,80}1/);
  for (const query of [
    "filter=saved",
    "q=повестка",
    "group=templates",
    "kind=file",
  ]) {
    assert.ok(page(query).includes(set + "agenda-file"), query);
  }
  const part = await open(set + "week");
  assert.ok(part.html.includes('href="' + set + 'agenda-file" data-tool'));
  const file = await open(set + "agenda-file");
  assert.ok(
    file.html.includes('data-tool-back href="' + set + 'week#part-notes"'),
  );
  assert.doesNotMatch(file.html, /kind=file/);
  assert.deepEqual(file.calls.at(-1)?.body, {
    target: {
      id: edition.id,
      version: edition.version,
      componentId: "agenda-file",
    },
    path: "templates/agenda.md",
  });
});

await test("a shared file id never hides another edition's files, v1 templates or ordinary resources", () => {
  const catalogue = feed(read("tools-edition"));
  const other = read("tools-edition");
  other.id = "second";
  // A collection alone is not a displayed part. A requirement has no direct link either.
  const system = other.showcase!.entries[0]!;
  assert.ok(system.kind === "system");
  system.parts.shift();
  delete other.showcase!.retired![0]!.parts;
  other.components
    .find((c) => c.id === "spelling")!
    .required.push("agenda-file");
  other.showcase!.featured!.catalogue!.push("agenda-file");
  catalogue.bundles.push(
    ...feed(verifiedClubBundle.parse(other)).bundles,
    ...feed(read("club-library")).bundles,
  );
  const raw = { resources: [resource(1, "Отдельный файл", "Шаблон")] };
  for (const query of ["", "kind=file"]) {
    const html = resourcesPage(
      person(),
      new URLSearchParams(query),
      raw,
      catalogue,
    );
    assert.ok(!html.includes(set + "agenda-file"));
    assert.ok(html.includes("/club-library/set/second/agenda-file"));
    assert.ok(html.includes("/club-library/set/weekly/scale"));
    assert.ok(html.includes("Отдельный файл"));
    assert.match(html, /Файлы для агента[\s\S]{0,80}3/);
  }
});

await test("featured cards respect the edition, their order and the full list at every size", () => {
  const edition = read("tools-edition");
  const catalogue = feed(edition);
  const show = (extra: number, kind = "") =>
    resourcesPage(
      person(),
      new URLSearchParams({ fragment: "results", kind }),
      {
        resources: Array.from({ length: extra }, (_, n) =>
          resource(n, "Ещё " + n, "Скиллы"),
        ),
      },
      catalogue,
    );
  const skills = (html: string) =>
    html.split(">Скиллы</h2>")[1]!.split(">Программы</h2>")[0]!;
  const links = (html: string) =>
    [...html.matchAll(/<h3><a href="([^"]+)"/g)].map((m) => m[1]);
  for (const n of [0, 2, 3]) {
    const block = skills(show(n));
    assert.deepEqual(links(block), [
      set + "check-facts",
      set + "collect-notes",
    ]);
    assert.ok(
      block.includes(
        'href="/courses/resources?kind=skill">Все ' + (7 + n) + " ",
      ),
    );
    assert.equal(links(show(n, "skill")).length, 7 + n);
  }
  const second = structuredClone(catalogue.bundles[0]!);
  second.id = "second";
  second.showcase!.featured!.catalogue = ["collect-notes", "check-facts"];
  catalogue.bundles.push(second);
  const both = show(0);
  assert.deepEqual(links(skills(both)), [
    set + "check-facts",
    set + "collect-notes",
    "/club-library/set/second/collect-notes",
    "/club-library/set/second/check-facts",
  ]);
  assert.match(both, /href="\/club-library\/set\/second\/week"/);
  assert.equal(links(show(0, "skill")).length, 14);
  delete second.showcase!.featured;
  assert.equal(links(skills(show(0))).length, 9);
  catalogue.bundles.pop();
  delete catalogue.bundles[0]!.showcase!.featured;
  for (const n of [2, 3]) {
    assert.equal(links(skills(show(n))).length, 7 + n);
    assert.doesNotMatch(skills(show(n)), />Все /);
  }
});

function withoutSystem() {
  const edition = read("tools-edition");
  const view = edition.showcase!;
  view.entries[0] = { id: "week", kind: "service" };
  view.featured!.home = ["report"];
  delete view.retired![0]!.parts;
  return verifiedClubBundle.parse(edition);
}

await test("a former whole bookmark opens and can be removed even without a system", async () => {
  const edition = withoutSystem();
  const { tools, saved } = sectionTools(feed(edition, [undefined]), []);
  assert.equal(saved.length, 1);
  assert.ok(!tools.includes(saved[0]!));
  assert.deepEqual(saved[0]!.target, {
    id: edition.id,
    version: edition.version,
    whole: true,
  });
  const page = await open(saved[0]!.href, { edition, saved: [undefined] });
  assert.equal(page.status, 200);
  assert.match(page.html, /aria-pressed="true"/);
  assert.deepEqual(
    page.calls.find((c) => c.path.endsWith("/files"))?.body,
    saved[0]!.target,
  );
  assert.equal(sectionTools(feed(edition), []).saved.length, 0);
  const alias = sectionTools(
    feed(read("tools-edition"), [undefined, "week"]),
    [],
  );
  assert.deepEqual(
    alias.saved.map((t) => t.href),
    [set + "week"],
  );
});

await test("the current edition owns its system link on desktop and in the section tabs", async () => {
  const first = read("tools-edition");
  const second = read("tools-edition");
  second.id = "second";
  const options = { edition: second, preceding: [first] };
  const system = "/club-library/set/second/week";
  assert.equal(
    (await open("/club-library/set/second", options)).location,
    system,
  );
  assert.equal(
    (await open("/club-library/collection/second/2.0.0/language", options))
      .location,
    system + "#part-language",
  );
  const page = await open(system, options);
  assert.equal(page.status, 200);
  assert.equal(
    page.html.split('href="' + system + '" aria-current="page"').length - 1,
    2,
  );
  assert.ok(!page.html.includes('href="' + set + 'week" aria-current="page"'));
  const child = await open("/club-library/set/second/report", options);
  assert.ok(child.html.includes('class="fmi" href="' + system + '"'));
});

await test("components determine cards and groups even when showcase entries are shuffled", () => {
  const edition = read("tools-edition");
  const show = (kind: string) =>
    resourcesPage(
      person(),
      new URLSearchParams({ fragment: "results", kind }),
      { resources: [] },
      feed(edition),
    );
  const top = show("");
  const skills = show("skill");
  const view = edition.showcase!;
  const picks = view.featured!;
  delete view.featured;
  const all = show("");
  view.entries.reverse();
  verifiedClubBundle.parse(edition);
  assert.ok(show("") === all);
  assert.ok(show("skill") === skills);
  view.featured = picks;
  assert.ok(show("") === top);
  assert.ok(show("skill") === skills);
});

await test("a collection without a system keeps its own projection and the way back", async () => {
  const edition = withoutSystem();
  const path = "/club-library/collection/sample-week/2.0.0/language";
  const target = {
    id: edition.id,
    version: edition.version,
    collectionId: "language",
  };
  const page = await open(path + "?group=skills", { edition });
  assert.equal(page.status, 200);
  assert.deepEqual(
    page.calls.find((c) => c.path.endsWith("/files"))?.body,
    target,
  );
  assert.ok(
    page.html.includes("&quot;collectionId&quot;:&quot;language&quot;"),
  );
  assert.match(
    page.html,
    /spelling\?group=skills&amp;fromCollection=language&amp;edition=2.0.0/,
  );
  const context = "?fromCollection=language&edition=2.0.0&group=skills";
  const child = await open(set + "spelling" + context, { edition });
  assert.ok(child.html.includes('href="' + path + '?group=skills"'));
  assert.ok(
    !(await open(set + "sheet-viewer" + context, { edition })).html.includes(
      'href="' + path,
    ),
  );
  for (const address of [
    path.replace("2.0.0", "1.0.0"),
    path.replace("language", "gone"),
  ]) {
    const stale = await open(address, { edition });
    assert.equal(stale.status, 404);
    assert.ok(!stale.calls.some((c) => c.path.endsWith("/files")));
  }
  assert.equal((await open(path, { edition, status: 403 })).status, 403);
});

await test("a collection lists service components once as text, even when required indirectly", async () => {
  for (const { roots, linked } of [
    { roots: ["start-here"], linked: [] },
    { roots: ["start-here", "spelling"], linked: ["spelling"] },
    { roots: ["week"], linked: [] },
    {
      roots: ["week", "start-here", "report"],
      linked: [
        "report",
        "report-lead",
        "collect-notes",
        "group-topics",
        "check-facts",
        "name-topics",
      ],
    },
  ]) {
    const edition = withoutSystem();
    edition.collections!.find((c) => c.id === "language")!.components = roots;
    const page = await open(
      "/club-library/collection/sample-week/2.0.0/language",
      {
        edition: verifiedClubBundle.parse(edition),
      },
    );
    assert.equal(page.status, 200);
    const section = page.html
      .split("<section data-included>")[1]!
      .split("</section>")[0]!;
    const count = linked.length + (roots.includes("week") ? 2 : 1);
    assert.ok(section.includes(`Полный состав (${count})`));
    assert.equal(section.match(/Как начать/g)?.length, 1);
    if (roots.includes("week"))
      assert.equal(section.match(/Рабочая неделя/g)?.length, 1);
    assert.deepEqual(
      [
        ...section.matchAll(
          /href="\/club-library\/set\/sample-week\/([^"?]+)/g,
        ),
      ].map((m) => m[1]),
      linked,
    );
    assert.equal(
      section.match(/class="rs-card /g)?.length ?? 0,
      linked.length ? 1 : 0,
    );
  }
});

await test("v1 collections keep their own card order, documentation and dependencies", async (t) => {
  const path = "/club-library/collection/weekly/1.2.0/reading?group=skills";
  const setPath = "/club-library/set/weekly/";
  const context = "?group=skills&fromCollection=reading&edition=1.2.0";
  const cases: [
    intro: string,
    guide: string,
    roots: string[],
    dependencies: string[],
    implicit?: boolean,
  ][] = [
    ["notes", "agenda", ["notes"], []],
    ["notes", "agenda", ["notes", "chart"], ["scale"]],
    ["summary", "agenda", ["summary"], ["notes"]],
    ["summary", "agenda", ["summary", "chart"], ["notes", "scale"]],
    ["summary", "agenda", ["chart", "summary", "notes"], ["scale"]],
    ["notes", "agenda", ["chart", "notes"], ["scale"], true],
    ["summary", "notes", ["review"], ["notes", "summary"]],
    ["notes", "summary", ["review", "notes"], ["summary"]],
    ["notes", "summary", ["summary", "notes", "review"], []],
    ["notes", "summary", ["summary"], ["notes"]],
    ["summary", "agenda", ["chart"], ["scale"]],
  ];
  for (const [intro, guide, roots, dependencies, implicit] of cases) {
    await t.test(
      `${implicit ? "implicit " : ""}${intro}, guide ${guide}, roots ${roots.join(", ")}`,
      async () => {
        const edition = read("club-library");
        if (implicit) {
          delete edition.introComponentId;
          edition.title = edition.components.find((c) => c.id === intro)!.title;
        } else edition.introComponentId = intro;
        edition.guideComponentId = guide;
        edition.collections![0]!.components = roots;
        const options = { edition: verifiedClubBundle.parse(edition) };
        const catalogue = sectionTools(feed(edition), []).tools.map(
          (tool) => tool.href,
        );
        assert.ok(!catalogue.includes(setPath + intro));
        assert.ok(!catalogue.includes(setPath + edition.guideComponentId));
        const page = await open(path, options);
        assert.equal(page.status, 200);
        const section = page.html
          .split("<section data-included>")[1]!
          .split("</section>")[0]!;
        const cards = roots.filter((id) => id !== guide);
        const docs = roots.filter((id) => id === guide);
        const items = [...cards, ...docs, ...dependencies];
        assert.ok(section.includes(`Полный состав (${items.length})`));
        assert.equal(
          section.match(/class="rs-card /g)?.length ?? 0,
          cards.length,
        );
        assert.deepEqual(
          [...section.matchAll(/href="([^"]+)"/g)].map((m) =>
            m[1]!.replaceAll("&amp;", "&"),
          ),
          items.map((id) => setPath + id + context),
        );
        assert.equal(section.includes("Документация"), items.includes(guide));
        for (const id of items) {
          const direct = await open(setPath + id + context, options);
          assert.equal(direct.status, 200);
          assert.ok(
            direct.html.includes(
              `href="${path}" aria-label="Назад к подборке"`,
            ),
          );
          assert.deepEqual(
            direct.calls.find((c) => c.path.endsWith("/files"))?.body,
            { id: edition.id, version: edition.version, componentId: id },
          );
        }
      },
    );
  }
});

await test("v1 editor and catalogue agree on visible components without a kind", async (t) => {
  const bundle = read("club-library");
  bundle.components[0]!.tags = ["bundle"];
  bundle.components[1]!.tags = ["bundle"];
  bundle.components[2]!.tags = ["bundle", "skill"];
  const { id, version } = bundle;
  const { tools } = sectionTools(feed(bundle), []);
  assert.deepEqual(
    tools
      .filter(
        (t) => t.kind === "other" && t.target && "componentId" in t.target,
      )
      .map((t) => t.title),
    ["Заметки"],
  );
  const api = process.env.API_URL;
  process.env.API_URL = "https://example.org";
  t.after(() => {
    if (api === undefined) delete process.env.API_URL;
    else process.env.API_URL = api;
  });
  t.mock.method(globalThis, "fetch", (_: unknown, init: { body: string }) => {
    const command = libraryAuthorCommand.parse(JSON.parse(init.body));
    return Promise.resolve(
      Response.json(
        command.action === "bundles"
          ? { editions: [] }
          : { bundle, active: version, revision: 1 },
      ),
    );
  });
  const { page } = await libraryEditor(
    "",
    new URLSearchParams({ id, version }),
  );
  assert.match(page, /Вид не определён – Заметки\. Участники/);
});

await test("search puts names first, forgives endings and the letter ё", () => {
  const { tools } = sectionTools(
    feed(read("tools-edition")),
    resourceFeed.parse({ resources: [] }).resources,
  );
  const ids = (query: string) =>
    findTools(tools, query).map((t) => t.entry!.id);
  assert.equal(ids("отчет")[0], "report");
  assert.deepEqual(ids("опечатка"), ["spelling"]);
  assert.deepEqual(ids("check-facts"), ["check-facts"]);
  assert.deepEqual(ids("программа"), ["sheet-viewer"]);
  assert.deepEqual(ids("нетакого"), []);
  assert.equal(ids(" ").length, tools.length);
  assert.equal(catalogueSearch(new URLSearchParams("q=%20")), undefined);
  assert.equal(
    catalogueSearch(new URLSearchParams({ q: "Отчёты недели" })),
    '{"query":"отчёт недел"}',
  );
});

await test("a page of each kind shows its own blocks and marks its kind in the menu", async () => {
  for (const [id, kind, has, not] of [
    ["week", "Агентская система", /data-composition/, /tl-none/],
    ["report", "Пайплайны", /Отдельный исполнитель/, /Понадобится/],
    ["group-topics", "Скиллы", /topics\.md/, /Ограничения/],
    [
      "sheet-viewer",
      "Программы",
      /<summary>Требования и ограничения<\/summary>[\s\S]*до 1000 строк/,
      /tl-ft/,
    ],
    ["agenda-file", "Агентская система", /data-copy-file/, /id="install"/],
  ] as const) {
    const { status, html } = await open(set + id);
    assert.equal(status, 200, id);
    assert.match(html, has, id);
    assert.doesNotMatch(html, not, id);
    assert.doesNotMatch(
      html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ""),
      /[Нн]абор|[Шш]аблон|undefined|\[object/,
      id,
    );
    const names = Array.from(html.matchAll(marked), (m) => m[1]!.trim());
    assert.ok(names.includes(kind), id + ": " + names.join(", "));
  }
  const steps = (await open(set + "report-lead")).html;
  assert.ok(steps.includes("Что происходит") && steps.includes("tl-num"));
  const program = (await open(set + "sheet-viewer")).html;
  assert.match(program, /Понадобится: Python 3\.12 или новее\./);
  const report = (await open(set + "report")).html;
  // The steps and the helper outside the main chain are named without a press.
  assert.match(report, /collect-notes[\s\S]*group-topics[\s\S]*check-facts/);
  assert.match(report, /name-topics/);
  const other = await open(
    set +
      "group-topics?file=" +
      encodeURIComponent("skills/group-topics/topics.md"),
  );
  assert.deepEqual(other.calls.at(-1)?.body, {
    target: {
      id: "sample-week",
      version: "2.0.0",
      componentId: "group-topics",
    },
    path: "skills/group-topics/topics.md",
  });
  // A name of a file from the address never reaches the request.
  const foreign = await open(set + "group-topics?file=../secret");
  assert.ok(!JSON.stringify(foreign.calls).includes("secret"));
});

await test("every page says what it is and how it is used before what it consists of", async () => {
  const order = (html: string, ...words: string[]) => {
    const places = words.map((word) => html.indexOf(word));
    assert.ok(!places.includes(-1), words[places.indexOf(-1)]);
    assert.deepEqual(
      places,
      places.toSorted((a, b) => a - b),
    );
  };
  const used = ">Как я этим пользуюсь</h2>";
  const own = ">Поставить себе</h2>";
  const system = (await open(set + "week")).html;
  order(
    system,
    "Учебная система на одну неделю",
    used,
    "В пятницу прошу отчёт",
    "Отправляю отчёт сам.</p>",
    ">Из чего состоит</h2>",
    own,
  );
  order(
    (await open(set + "report-lead")).html,
    "Начинает с записей",
    used,
    'class="tl-scw"',
    ">Что здесь написано</h2>",
    "<code>notes list</code>",
    ">Сам скилл</h2>",
    own,
  );
  order(
    (await open(set + "sheet-viewer")).html,
    used,
    ">Что умеет</h2>",
    own,
    "Требования и ограничения",
    "Другие способы получить файлы",
  );
  order(
    (await open(set + "agenda-file")).html,
    used,
    ">Что здесь написано</h2>",
    ">Куда положить</h2>",
    ">Сам файл</h2>",
  );
  // An edition of the same format made before these fields keeps its pages.
  const before = read("tools-edition");
  delete before.showcase!.manual;
  for (const entry of before.showcase!.entries) {
    if ("usage" in entry) delete entry.usage;
    if ("notes" in entry) delete entry.notes;
  }
  for (const id of ["week", "report-lead", "sheet-viewer", "agenda-file"]) {
    const { status, html } = await open(set + id, { edition: before });
    assert.equal(status, 200, id);
    assert.doesNotMatch(
      html,
      /Как я этим пользуюсь|Что здесь написано|Начни с|undefined/,
      id,
    );
  }
});

await test("the system shows every part at once with what each thing does", async () => {
  const { html } = await open(set + "week");
  const parts = html.split('<li class="tl-box" id="part-').slice(1);
  assert.deepEqual(
    parts.map((part) => part.split('"')[0]),
    ["notes", "weekly-report", "language"],
  );
  assert.match(
    parts[0]!,
    /Записи и план встречи лежат рядом[\s\S]*Собирает записи за неделю[\s\S]*План короткой встречи/,
  );
  assert.match(
    parts[1]!,
    /Отчёт недели <small>Пайплайн, 6 скиллов<\/small>[\s\S]*Открывает таблицу рядом с отчётом/,
  );
  assert.match(parts[2]!, /Отчёт без опечаток/);
});

await test("a node and a switch work by their address, without a script", async () => {
  const chosen = (await open(set + "report?node=check-facts")).html;
  assert.match(
    chosen,
    /data-node="check-facts" aria-controls="tl-pane" aria-current="true"/,
  );
  assert.match(chosen, /<div data-pane="check-facts">/);
  assert.match(chosen, /<div data-pane="_start" hidden>/);
  const off = (await open(set + "week?without=language,notes")).html;
  assert.match(off, /Меня интересует: Отчёт\./);
  assert.match(
    off,
    /href="\?without=notes#install" data-switch="language" aria-checked="false"/,
  );
  const none = (await open(set + "week?without=language,notes,weekly-report"))
    .html;
  assert.match(none, /Ничего не выбрано/);
});

await test("a scene connects the two captions through the icon of its tool", async () => {
  const { html } = await open(set + "collect-notes");
  const scene = html
    .split('<figure class="tl-scw">')[1]!
    .split("</figure>")[0]!;
  const tile = html
    .split('class="hero object-heading"')[1]!
    .split("</a>")[1]!
    .match(/<svg.*?<\/svg>/)?.[0];
  assert.ok(tile);
  const [before, rest] = scene.split('<span class="sc-m" aria-hidden="true">');
  assert.ok(before?.includes("Разные записи"));
  const [arrow, after] = rest!.split("</span>");
  assert.match(
    arrow!,
    /<svg class="sc-tip"[^>]*stroke="currentColor"[^>]*><path d="M5 2l5 5-5 5"/,
  );
  // The picture is the same as in the heading, only of another size.
  const drawing = (svg: string) =>
    svg.split("</svg>")[0]!.replace(/^[^>]*>/, "");
  assert.equal(drawing(arrow!.slice(arrow!.indexOf("<svg"))), drawing(tile));
  assert.ok(after?.startsWith("<small>Одна папка</small>"));
});

// Check the shipped styles alongside the rendered connector. A narrow scene
// puts the caption below the result so the arrow still meets the block itself.
await test("the arrow points right in a row and down in a narrow scene", () => {
  const css = readFileSync("dist/browser/cabinet.css", "utf8");
  const [wide, narrow] = css.split(
    /@container \(max-width: 560px\)\{(?=\.tl-sc\{)/,
  );
  assert.ok(wide && narrow);
  assert.ok(/\.tl-sc\{[^}]*"before tool after"/.test(wide));
  assert.ok(/\.sc-m\{[^}]*grid-area:tool[^}]*display:flex/.test(wide));
  const lines = wide.match(/\.sc-m::before,\.sc-m::after\{([^}]*)\}/)?.[1];
  assert.ok(lines && lines.includes('content:""') && lines.includes("flex:1"));
  assert.ok(
    lines.includes("height:2px") && lines.includes("background:currentColor"),
  );
  const right = wide.match(/\.sc-tip\{[^}]*right:(-?[\d.]+)px/)?.[1];
  assert.ok(/\.tl-sc\{[^}]*"from" "before" "tool" "after" "to"/.test(narrow));
  assert.ok(/\.sc-m\{[^}]*flex-direction:column/.test(narrow));
  assert.ok(/\.sc-m::before,\.sc-m::after\{[^}]*width:2px/.test(narrow));
  assert.ok(/\.sc-tip\{[^}]*rotate\(90deg\)/.test(narrow));
  const bottom = narrow.match(/\.sc-tip\{[^}]*bottom:(-?[\d.]+)px/)?.[1];
  // The apex at (10, 7) sits 4px inside the 14px SVG, also after rotation.
  // Keep it within one line thickness of the end of the connector.
  for (const inset of [right, bottom]) {
    assert.ok(Math.abs(Number(inset) + 4) <= 2, `Arrowhead inset: ${inset}px`);
  }
});

await test("the weekly report graph draws its connections in the theme's text colour", async () => {
  const edition = read("tools-edition");
  const entry = edition.showcase!.entries.find((e) => e.id === "draw-chart");
  assert.ok(entry?.kind === "skill" && entry.scene);
  entry.scene.after = { caption: "Связи видны", block: { type: "graph" } };
  const { html } = await open(set + "draw-chart", { edition });
  const graph = html
    .split('<figure class="tl-scw">')[1]!
    .split("</figure>")[0]!;
  assert.match(graph, /class="sc-g"><svg[^>]*><g stroke="currentColor"/);
  const css = readFileSync("dist/browser/cabinet.css", "utf8");
  assert.ok(/\.sc-g svg\{[^}]*color:var\(--mfg\)/.test(css));
});

await test("a pipeline used by another shows its own illustration and link", async () => {
  const edition = read("tools-edition");
  const report = edition.showcase!.entries.find((e) => e.kind === "pipeline")!;
  report.scene = edition.showcase!.entries.find(
    (e) => e.kind === "skill",
  )!.scene!;
  const copy = structuredClone(report);
  copy.id = "second";
  copy.flow.steps[0]!.helpers = ["report"];
  edition.showcase!.entries.push(copy);
  const original = edition.components.find((c) => c.id === "report")!;
  edition.components.push({
    ...original,
    id: "second",
    title: "Второй",
    files: original.files.map((f) => ({ ...f, path: "second/" + f.path })),
  });
  edition.optional.push("second");
  verifiedClubBundle.parse(edition);
  const { html } = await open(set + "second?node=report", { edition });
  const pane = html
    .split('<div data-pane="report">')[1]
    ?.split("data-pane=")[0];
  assert.ok(pane?.includes("tl-scw") && pane.includes(set + "report"));
});

await test("a pipeline archive includes even optional members shown on its page", async () => {
  const edition = read("tools-edition");
  const { html } = await open(set + "report", { edition });
  const target = JSON.parse(
    /data-download="([^"]+)"/.exec(html)![1]!.replaceAll("&quot;", '"'),
  ) as { components: string[] };
  const zip = await JSZip.loadAsync(await clubArchive(edition, target));
  assert.ok(zip.file("bundle.json"));
  const content = await zip.file("bundle.json")!.async("string");
  assert.ok(
    verifiedClubBundle
      .parse(JSON.parse(content))
      .components.some((c: { id: string }) => c.id === "draw-chart"),
  );
});

await test("copied requests and installation instructions omit private links", async () => {
  const edition = read("tools-edition");
  const pipeline = edition.showcase!.entries.find(
    (e) => e.kind === "pipeline",
  )!;
  const link = "https://example.org/read?token=private";
  pipeline.asks = [{ say: "Открой " + link, result: "Ответ" }];
  pipeline.install = { agent: "Поставь " + link };
  const { html } = await open(set + "report", { edition });
  assert.ok(!html.includes(link));
});

await test("repeated highlights keep priority at maximum file size", () => {
  assert.equal(exampleText("abcd<", ["bc", "ab", "cd"]), "a<em>bc</em>d&lt;");
  const start = performance.now();
  const result = exampleText("x".repeat(131072), ["x"]);
  assert.ok(performance.now() - start < 1500);
  assert.equal(result, "<em>x</em>".repeat(131072));
});

await test("the prompt names the chosen parts and keeps what they require", () => {
  const [bundle] = feed(read("tools-edition")).bundles;
  assert.ok(bundle && showing(bundle));
  const all = composition(bundle);
  const whole = installChosen(all, []);
  assert.equal(whole.count, 3);
  assert.deepEqual(whole.added, []);
  // The agent begins with the file the edition names, looks first and offers.
  assert.match(
    whole.prompt,
    /^Изучи архив «Рабочая неделя», который я скачал\. Начни с files\/start\/README\.md\.\nПосмотри, .*До моего согласия ничего не меняй\.$/,
  );
  const report = installChosen(all, ["notes", "language"]);
  assert.deepEqual(report.components, ["week", "report", "sheet-viewer"]);
  assert.match(report.prompt, /\nМеня интересует: Отчёт\.\n/);
  assert.doesNotMatch(report.prompt, /spelling|Повестка|CLAUDE|клуб/i);
  const edition = read("tools-edition");
  // The file to begin with is named only where it comes along.
  const needs = (id: string) =>
    edition.components.find((c) => c.id === id)!.required;
  needs("week").splice(needs("week").indexOf("start-here"), 1);
  needs("report").push("start-here");
  needs("spelling").push("agenda-file");
  const [linked] = feed(edition).bundles;
  assert.ok(linked && showing(linked));
  const kept = installChosen(composition(linked), ["notes", "weekly-report"]);
  assert.deepEqual(kept.added, ["Повестка встречи"]);
  assert.doesNotMatch(kept.prompt, /Начни с/);
  assert.match(
    installChosen(composition(linked), ["notes", "language"]).prompt,
    /Начни с files\/start\/README\.md\./,
  );
  assert.deepEqual(installChosen(all, ["notes", "language", "weekly-report"]), {
    count: 0,
    components: [],
    added: [],
    prompt: "Ничего не выбрано",
  });
});

await test("one skill or program asks whether the person already has something like it", async () => {
  const edition = read("tools-edition");
  // Without words of its own the request is written by the platform.
  for (const e of edition.showcase!.entries)
    if ("install" in e) delete e.install;
  for (const id of ["draw-chart", "spelling", "sheet-viewer"]) {
    const { html } = await open(set + id, { edition });
    assert.match(html, /Посмотри, нет ли у меня уже похожего/, id);
    assert.doesNotMatch(html, /предложи, что взять/, id);
  }
  const { html } = await open(set + "report", { edition });
  assert.match(html, /предложи, что взять/);
});

await test("a request of the edition stands alone and the archive waits below", async () => {
  const edition = read("tools-edition");
  const entry = (id: string) =>
    edition.showcase!.entries.find((e) => e.id === id)!;
  const own = "Открой https://github.com/example/report и покажи план.";
  Object.assign(entry("report"), {
    repository: "https://github.com/example/report",
    install: { agent: own },
  });
  const { html } = await open(set + "report", { edition });
  assert.ok(html.includes(own));
  assert.doesNotMatch(html, /Скачай архив/);
  assert.match(html, /В архиве – сами файлы/);
  // Without a source the archive is the only way, so it stays the first step.
  const kept = "Покажи план установки из моего архива.";
  Object.assign(entry("check-facts"), { install: { agent: kept } });
  const packed = await open(set + "check-facts", { edition });
  assert.match(
    packed.html,
    /Скачай архив[\s\S]*Покажи план установки из моего/,
  );
  // What is written about the original is shown even when the text is elsewhere.
  Object.assign(entry("spelling"), {
    notes: [{ title: "Когда звать", text: "Перед отправкой" }],
  });
  const skill = await open(set + "spelling", { edition });
  assert.match(skill.html, /Что здесь написано[\s\S]*Перед отправкой/);
});

await test("old addresses of an edition lead to the system, its part or a page that explains", async () => {
  const where = async (address: string) => {
    const { status, location } = await open(address);
    return [status, location];
  };
  const system = set + "week";
  assert.deepEqual(await where("/club-library"), [303, "/courses/resources"]);
  assert.deepEqual(await where("/club-library/set/sample-week"), [303, system]);
  // A version in an address of a collection may be any: the page is current.
  for (const version of ["1.0.0", "2.0.0"])
    assert.deepEqual(
      await where(`/club-library/collection/sample-week/${version}/language`),
      [303, system + "#part-language"],
    );
  assert.deepEqual(
    await where("/club-library/collection/sample-week/1.0.0/gone"),
    [303, system],
  );
  // The choice made on the page stays in the address of its part.
  assert.deepEqual(await where(system + "?part=language&without=notes"), [
    303,
    system + "?without=notes#part-language",
  ]);
  assert.equal((await open(system + "?part=gone")).status, 200);
  const retired = await open(set + "old-table", { saved: ["old-table"] });
  assert.equal(retired.status, 200);
  assert.match(retired.html, /Раньше здесь была общая таблица/);
  assert.match(retired.html, /week#part-notes/);
  assert.match(retired.html, /sheet-viewer/);
  // It offers the nearest and gives no files of another tool.
  assert.doesNotMatch(
    retired.html,
    /data-rs="archive"|id="cl-choice"|data-copy-file|id="install"/,
  );
  assert.match(retired.html, /aria-pressed="true"/);
  const unsaved = await open(set + "old-table");
  assert.doesNotMatch(
    unsaved.html.split("</h1>")[1]!.split("</div>")[0]!,
    /data-rs="save"/,
  );
  const service = await open(set + "start-here");
  assert.equal(service.status, 200);
  assert.match(service.html, /приходит вместе с другими инструментами/);
  for (const address of [set + "missing", "/club-library/set/other/week"])
    assert.equal((await open(address)).status, 404, address);
  const refused = await open(set + "week", { status: 403 });
  assert.equal(refused.status, 403);
  assert.match(refused.html, /href="\/club"/);
  assert.doesNotMatch(refused.html, /Рабочая неделя/);
});

await test("an edition of the first format keeps its pages, files and collections", async () => {
  const edition = read("club-library");
  const page = await open("/club-library/set/weekly/review", { edition });
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.html, /tl-flow|tl-none|undefined/);
  const collection = "/club-library/collection/weekly/1.2.0/reading";
  assert.equal((await open(collection, { edition })).status, 200);
  assert.equal(
    (await open(collection.replace("1.2.0", "1.0.0"), { edition })).status,
    404,
  );
  const whole = await open("/club-library/set/weekly", { edition });
  assert.equal(whole.status, 200);
  assert.match(whole.html, /data-rs="archive"/);
  assert.doesNotMatch(
    whole.html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ""),
    />[^<]*[Нн]абор/,
  );
});

await test("only a member is offered the one-time request", async () => {
  const author = person({
    author: true,
    club: { expires: null, previous: null },
  });
  const legacy = await open("/club-library/set/weekly/review", {
    edition: read("club-library"),
    cabinet: author,
  });
  assert.ok(
    !legacy.html.includes("cl-choice") && !legacy.html.includes("rs-more"),
  );
  assert.match((await open(set + "report")).html, /id="cl-choice"/);
  assert.doesNotMatch(
    (await open(set + "report", { cabinet: author })).html,
    /id="cl-choice"/,
  );
});

await test("a request for a part of the system names the smallest exact choice", () => {
  const edition = read("tools-edition");
  const intent = libraryIntent.parse({ id: "sample-week", version: "2.0.0" });
  const ticket = {
    selectionId: "sel_example",
    expiresAt: "2030-01-01T10:00:00Z",
  };
  const command = (selected?: string[]) =>
    /--selection-id=sel_example[^\n]*/.exec(
      clubTask(
        intent,
        overview(edition),
        "",
        "https://example.org",
        ticket,
        selected,
      ),
    )![0];
  assert.match(command(), /--whole/);
  const part = command(["week", "report", "sheet-viewer"]);
  assert.deepEqual(
    Array.from(part.matchAll(/--component=(\S+)/g), (m) => m[1]),
    ["week", "report", "sheet-viewer"],
  );
  assert.doesNotMatch(part, /--whole/);
});

await test("an archive is named by the tool, without the word of the platform", () => {
  const key = { id: "sample-week", version: "2.0.0" };
  const names = [
    archiveName({ ...key, whole: true }),
    archiveName({ ...key, componentId: "report" }),
    archiveName({ ...key, collectionId: "notes" }),
    archiveName({ ...key, components: ["week", "report"] }),
  ];
  assert.equal(new Set(names).size, 4);
  for (const name of names) {
    assert.match(name, /^[a-z0-9.-]+\.zip$/);
    assert.doesNotMatch(name, /club/);
  }
});

await test("paths of a home folder and outside links are listed for the eye with their places", () => {
  const edition = read("tools-edition");
  const system = edition.showcase!.entries.find((e) => e.kind === "system")!;
  Object.assign(system, {
    lead: "Папка ~/Work/Notes. Описание – https://example.org/week. [См.](HTTPS://example.org/Item_(name)).",
  });
  const { paths, links } = mentions(edition);
  assert.deepEqual([...paths.keys()], ["~/Work/Notes"]);
  assert.match(
    paths.get("~/Work/Notes")![0]!,
    /showcase\.entries\[week\]\.lead/,
  );
  assert.ok(links.has("https://example.org/week"));
  assert.ok(links.has("HTTPS://example.org/Item_(name)"));
  assert.ok(links.has("https://github.com/example/spelling"));
  assert.deepEqual(personalData(edition), []);
});
