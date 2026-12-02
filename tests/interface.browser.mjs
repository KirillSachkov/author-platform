// Touch, keyboard and focus of the built pages in a real browser, over a synthetic API.
// usage: node tests/interface.browser.mjs [--out DIR] (after npm run build)
// The playwright package is taken from DESIGN_TOOLS and stays outside the product.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "node:util";
import { json, readJson, startWebFixture } from "./web-auth.fixture.ts";

const { values: args } = parseArgs({
  options: { out: { type: "string", default: ".evidence/interface" } },
});
const need = createRequire(
  join(process.env.DESIGN_TOOLS ?? ".", "package.json"),
);
const { chromium } = need("playwright");
await mkdir(args.out, { recursive: true });

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const course = id(1);
const guide = id(2);
const lesson = (n) => ({ id: id(100 + n), materialId: id(200 + n) });
const outline = () => [
  { id: id(11), title: "Подготовка", lessons: [1, 2, 3].map(lesson) },
  { id: id(12), title: "Запись", lessons: [lesson(4)] },
  { id: id(13), title: "Монтаж", lessons: [] },
  lesson(5),
];
const numbers = (entries) =>
  entries.map((e) =>
    "lessons" in e
      ? [e.title, ...e.lessons.map((l) => Number(l.id.slice(-3)) - 100)]
      : Number(e.id.slice(-3)) - 100,
  );
const start = [["Подготовка", 1, 2, 3], ["Запись", 4], ["Монтаж"], 5];

async function open(t, options = {}) {
  const state = {
    entries: options.entries ?? outline(),
    version: 1,
    saves: 0,
    sections: [
      {
        title: "Сначала",
        steps: [1, 2, 3].map((n) => ({ kind: "material", id: id(200 + n) })),
      },
      { title: "Потом", steps: [{ kind: "material", id: id(204) }] },
    ],
    refuse: false,
  };
  const guideView = () => ({
    id: guide,
    kind: "navigation",
    scope: null,
    version: state.version,
    draft: { title: "Навигация", sections: state.sections },
    published: null,
  });
  const web = await startWebFixture(async (req, res) => {
    const path = new URL(req.url, "http://api").pathname;
    if (path === "/api/v1/author")
      return json(res, 200, {
        accountId: "author",
        email: "author@example.test",
        role: "author",
      });
    if (path === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "author@example.test",
        author: true,
        club: { expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    if (path === "/api/v1/courses/library")
      return json(res, 200, { courses: [], materials: [], purchases: [] });
    if (path === "/api/v1/courses/knowledge") {
      if (options.slow) await options.slow();
      return json(res, 200, {
        topics: [],
        programmes: [{ id: course, title: "Подкаст" }],
        cards: [],
      });
    }
    if (path === "/api/v1/courses/live") return json(res, 200, { items: [] });
    if (path === "/api/v1/courses/club/guides") {
      const command = await readJson(req);
      if (command.action === "save") {
        state.version++;
        state.sections = command.draft.sections;
        return json(res, 200, guideView());
      }
      return json(res, 200, {
        guides: [guideView()],
        selections: [],
        targets: [1, 2, 3, 4].map((n) => ({
          kind: "material",
          id: id(200 + n),
          title: "Материал " + n,
          route: "/lessons/" + id(200 + n),
        })),
      });
    }
    if (path === "/api/v1/courses") {
      const command = await readJson(req);
      if (command.action === "save") {
        if (state.refuse) return json(res, 409, { error: "conflict" });
        assert.equal(command.version, state.version);
        state.saves++;
        state.version++;
        state.entries = command.entries;
        return json(res, 200, {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        });
      }
      return json(res, 200, {
        course: {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        },
        materials: Array.from({ length: 40 }, (_, i) => ({
          id: id(201 + i),
          title: "Урок " + (i + 1),
          version: 1,
          released: 1,
          generation: 0,
          open: false,
        })),
      });
    }
    return json(res, 404, { error: "not_found" });
  });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: options.desktop
      ? { width: 1440, height: 900 }
      : { width: 390, height: 844 },
    hasTouch: !options.desktop,
    isMobile: !options.desktop,
    locale: "ru-RU",
  });
  await context.addCookies([
    { name: "session", value: "author", url: web.url },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  t.after(async () => {
    await browser.close();
    await web.close();
    assert.deepEqual(errors, []);
  });
  const touches = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    touches.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: ["touchEnd", "touchCancel"].includes(type)
        ? []
        : [{ x, y, id: 1 }],
    });
  return { web, page, touch, state };
}
const row = (n) => `[data-id="${id(100 + n)}"]`;
const moduleCard = (n) => `[data-id="${id(10 + n)}"]`;
const handle = (item) => `${item} [data-handle]`;
const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
// Carries a handle to a part of another element, as a finger does.
async function carry({ page, touch }, from, to, part = 0.5, end = "touchEnd") {
  const source = page.locator(from).first();
  await source.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [x, y] = middle(await source.boundingBox());
  const box = await page.locator(to).first().boundingBox();
  const aim = box.y + box.height * part;
  await touch("touchStart", x, y);
  for (let step = 1; step <= 8; step++)
    await touch("touchMove", x, y + ((aim - y) * step) / 8);
  if (end !== "hold") await touch(end);
}
async function opened(setup, path = "/author/courses/" + course) {
  await setup.page.goto(setup.web.url + path, { waitUntil: "load" });
  return setup;
}
// A saved move draws the page again with the new version.
const saved = (setup, version) =>
  setup.page.waitForSelector(`#editor[data-version="${version}"]`);
// Nothing is held or marked once a touch is over.
const released = (page) =>
  page.waitForFunction(() => !document.querySelector(".drag,.over"));

await test("a finger moves a lesson inside its module, to another one and out of it", async (t) => {
  const setup = await opened(await open(t));
  const { state } = setup;
  await carry(setup, handle(row(1)), row(2), 0.8);
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await carry(setup, handle(row(3)), row(2), 0.2);
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 3, 2, 1]);
  // The last place of a list is reachable.
  await carry(setup, handle(row(3)), row(1), 0.8);
  await saved(setup, 4);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await carry(setup, handle(row(2)), row(4), 0.8);
  await saved(setup, 5);
  assert.deepEqual(numbers(state.entries)[1], ["Запись", 4, 2]);
  await carry(setup, handle(row(4)), moduleCard(3) + " [data-list]");
  await saved(setup, 6);
  assert.deepEqual(numbers(state.entries)[2], ["Монтаж", 4]);
  await carry(setup, handle(row(4)), row(5), 0.2);
  await saved(setup, 7);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 1, 3],
    ["Запись", 2],
    ["Монтаж"],
    4,
    5,
  ]);
  const shown = await setup.page
    .locator("#editor [data-material]")
    .evaluateAll((rows) =>
      rows.map((r) => Number(r.dataset.id.slice(-3)) - 100),
    );
  assert.deepEqual(shown, [1, 3, 2, 4, 5]);
});

await test("a finger moves a whole module over the lessons of another one", async (t) => {
  const setup = await opened(await open(t));
  await carry(setup, handle(moduleCard(2)), row(1), 0.2);
  await saved(setup, 2);
  assert.deepEqual(
    numbers(setup.state.entries).map((e) => e[0] ?? e),
    ["Запись", "Подготовка", "Монтаж", 5],
  );
  assert.deepEqual(numbers(setup.state.entries)[0], ["Запись", 4]);
});

await test("a row dropped between two cards lands between them", async (t) => {
  const setup = await opened(await open(t));
  const { page, touch, state } = setup;
  const gap = async () => {
    const card = await page.locator(moduleCard(2)).boundingBox();
    return card.y - 5;
  };
  const toGap = async (from) => {
    await page
      .locator(moduleCard(2))
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    const [x, y] = middle(await page.locator(from).first().boundingBox());
    const aim = await gap();
    await touch("touchStart", x, y);
    for (let step = 1; step <= 8; step++)
      await touch("touchMove", x, y + ((aim - y) * step) / 8);
    await touch("touchEnd");
  };
  await toGap(handle(row(1)));
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 3],
    1,
    ["Запись", 4],
    ["Монтаж"],
    5,
  ]);
  await toGap(handle(moduleCard(3)));
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 3],
    1,
    ["Монтаж"],
    ["Запись", 4],
    5,
  ]);
});

await test("a held row shows itself and its new place, and a cancelled touch changes nothing", async (t) => {
  const setup = await opened(await open(t));
  const { page, touch, state } = setup;
  await carry(setup, handle(row(1)), row(3), 0.2, "hold");
  assert.deepEqual(
    await page
      .locator(".drag,.over")
      .evaluateAll((els) =>
        els.map(
          (el) =>
            el.dataset.id.slice(-3) +
            (el.classList.contains("drag") ? " held" : " place"),
        ),
      ),
    ["101 held", "103 place"],
  );
  await page.screenshot({ path: join(args.out, "touch-course.png") });
  await touch("touchCancel");
  await released(page);
  // A tap, a trembling finger and a return to the same place are not moves.
  const box = await page.locator(handle(row(2))).boundingBox();
  const [x, y] = middle(box);
  // The place for a finger is larger than the mark.
  for (const [dx, dy] of [
    [-20, 0],
    [15, 0],
    [0, -20],
    [0, 20],
  ])
    assert.equal(
      await page.evaluate(
        ([px, py]) =>
          document
            .elementFromPoint(px, py)
            ?.closest("[data-handle]")
            ?.closest("[data-id]")?.dataset.id,
        [x + dx, y + dy],
      ),
      id(102),
      `${dx} ${dy}`,
    );
  await touch("touchStart", x, y);
  await touch("touchMove", x + 2, y + 3);
  await touch("touchEnd");
  await carry(setup, handle(row(2)), row(2), 0.6);
  await carry(setup, handle(row(2)), row(1), 0.8);
  await carry(setup, handle(row(2)), row(3), 0.2);
  // Nothing of the editor lies under the finger.
  await carry(setup, handle(row(2)), ".ebar");
  await released(page);
  // A later move is the first one to be saved.
  await carry(setup, handle(row(1)), row(2), 0.8);
  await saved(setup, 2);
  assert.equal(state.saves, 1);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 1, 3],
    ...start.slice(1),
  ]);
});

await test("the page scrolls under a finger beside the handle and at the edge while a row is held", async (t) => {
  const long = [
    {
      id: id(11),
      title: "Подготовка",
      lessons: Array.from({ length: 30 }, (_, i) => lesson(i + 1)),
    },
  ];
  const setup = await opened(await open(t, { entries: long }));
  const { page, touch, state } = setup;
  await page
    .locator(row(3))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const before = await page.evaluate(() => scrollY);
  const title = await page.locator(row(3) + " .rtt").boundingBox();
  await touch("touchStart", title.x + 8, title.y + 8);
  for (let step = 1; step <= 10; step++)
    await touch("touchMove", title.x + 8, title.y + 8 - step * 20);
  await touch("touchEnd");
  await page.waitForFunction((y) => scrollY > y + 80, before);

  await page
    .locator(row(1))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [x, y] = middle(await page.locator(handle(row(1))).boundingBox());
  const from = await page.evaluate(() => scrollY);
  await touch("touchStart", x, y);
  await touch("touchMove", x, y + 30);
  await touch("touchMove", x, 820);
  // The finger stands still and the list goes on.
  await page.waitForFunction((top) => scrollY > top + 600, from);
  await touch("touchMove", x, 500);
  await touch("touchEnd");
  await saved(setup, 2);
  assert.equal(state.saves, 1);
  const order = numbers(state.entries)[0].slice(1);
  assert.ok(order.indexOf(1) > 8, String(order));
  assert.equal(order.length, 30);

  // A row taken at the edge keeps the page still on its way back from there.
  await page.locator(row(20)).evaluate((el) => {
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 715);
  });
  const [edgeX, edgeY] = middle(
    await page.locator(handle(row(20))).boundingBox(),
  );
  assert.ok(edgeY > 725 && edgeY < 767, String(edgeY));
  const still = await page.evaluate(() => scrollY);
  await touch("touchStart", edgeX, edgeY);
  await touch("touchMove", edgeX, edgeY - 10);
  await page.waitForSelector(".drag");
  await page.evaluate(async () => {
    for (let frame = 0; frame < 20; frame++)
      await new Promise(requestAnimationFrame);
  });
  assert.equal(await page.evaluate(() => scrollY), still);
  await touch("touchCancel");
  await released(page);
});

await test("a refused move returns the confirmed order", async (t) => {
  const setup = await opened(await open(t));
  setup.state.refuse = true;
  await carry(setup, handle(row(1)), row(3), 0.8);
  await setup.page.getByText("Загрузить сохранённую программу").waitFor();
  const shown = await setup.page
    .locator(moduleCard(1) + " [data-material]")
    .evaluateAll((rows) =>
      rows.map((r) => Number(r.dataset.id.slice(-3)) - 100),
    );
  assert.deepEqual(shown, [1, 2, 3]);
});

await test("the keyboard and the mouse keep moving rows", async (t) => {
  const setup = await opened(await open(t, { desktop: true }));
  const { page, state } = setup;
  await page.locator(handle(row(1))).focus();
  await page.keyboard.press("ArrowDown");
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await page.waitForFunction(
    (moved) =>
      document.activeElement?.closest("[data-id]")?.dataset.id === moved,
    id(101),
  );
  await page.keyboard.press("ArrowUp");
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries), start);
  await page.locator(handle(row(2))).dragTo(page.locator(row(1)), {
    targetPosition: { x: 60, y: 4 },
  });
  await saved(setup, 4);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
});

await test("the author previews unsaved navigation and returns to the same draft", async (t) => {
  const { page } = await opened(await open(t), "/author/guides/" + guide);
  const title = page.getByRole("textbox", { name: "Название", exact: true });
  await title.fill("Новый порядок");
  await page.getByRole("button", { name: "Как ученик" }).click();
  assert.equal(await title.isVisible(), false);
  assert.equal(
    await page.getByRole("button", { name: "Опубликовать" }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("heading", { name: "Новый порядок" }).isVisible(),
    true,
  );
  await page.getByRole("button", { name: "Правка" }).click();
  assert.equal(await title.inputValue(), "Новый порядок");
  assert.equal(await title.isVisible(), true);
});

await test("the author can return to learning from the phone and tablet menus", async (t) => {
  const { page } = await opened(await open(t));
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const learning = page.getByRole("link", { name: "Обучение", exact: true });
    assert.equal(await learning.isVisible(), true);
    assert.equal(await learning.getAttribute("href"), "/");
  }
});

await test("a finger moves sections and steps of a navigation; a tap keeps its menu and the keyboard its order", async (t) => {
  const setup = await opened(await open(t), "/author/guides/" + guide);
  const { page, state } = setup;
  const mark = (key, n) => `:nth-match([data-row="${key}"], ${n})`;
  const grip = (key, n) => `${mark(key, n)} > .menu.hdl summary`;
  const sectionGrip = (n) =>
    `:nth-match([data-row="section"], ${n}) > .erow .menu.hdl summary`;
  const save = async () => {
    const reply = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await page.locator("[data-save]").click();
    assert.equal((await reply).status(), 200);
    return state.sections.map((s) => [
      s.title,
      ...s.steps.map((step) => Number(step.id.slice(-3)) - 200),
    ]);
  };
  await carry(setup, grip("s0", 1), mark("s0", 3), 0.6);
  assert.equal(await page.locator("details.menu[open]").count(), 0);
  assert.deepEqual(await save(), [
    ["Сначала", 2, 3, 1],
    ["Потом", 4],
  ]);
  await carry(setup, sectionGrip(2), mark("s0", 1), 0.2);
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 2, 3, 1],
  ]);
  // A finger that trembles at the edge of a row does not move it.
  await page
    .locator(mark("s1", 1))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [edgeX] = middle(await page.locator(grip("s1", 1)).boundingBox());
  const first = await page.locator(mark("s1", 1)).boundingBox();
  const bottom = first.y + first.height - 3;
  await setup.touch("touchStart", edgeX, bottom);
  await setup.touch("touchMove", edgeX, bottom + 5);
  await setup.touch("touchMove", edgeX, bottom + 8);
  await setup.touch("touchEnd");
  await released(page);
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 2, 3, 1],
  ]);
  // A short carry back to its place does not open the menu of the handle.
  const [shortX, shortY] = middle(
    await page.locator(grip("s1", 2)).boundingBox(),
  );
  await setup.touch("touchStart", shortX, shortY);
  await setup.touch("touchMove", shortX, shortY + 10);
  await page.waitForSelector(".drag");
  await page.evaluate(() => {
    window.clicked = new Promise((done) =>
      window.addEventListener("click", () => done("click"), {
        capture: true,
        once: true,
      }),
    );
  });
  await setup.touch("touchEnd");
  await released(page);
  await page.evaluate(() => window.clicked);
  assert.equal(await page.locator("details.menu[open]").count(), 0);
  // A longer carry leaves no click behind, and the next tap is a tap.
  await setup.touch("touchStart", shortX, shortY);
  for (const shift of [10, 24])
    await setup.touch("touchMove", shortX, shortY + shift);
  await page.waitForSelector(".drag");
  await setup.touch("touchEnd");
  // A finger needs this long to come back; a faster touch is not a tap for a browser.
  await page.waitForTimeout(120);
  await setup.touch("touchStart", shortX, shortY);
  await setup.touch("touchEnd");
  await page.locator("details.menu[open]").waitFor({ timeout: 5000 });
  await page.locator("details.menu[open] summary").tap();
  await page.waitForFunction(
    () => !document.querySelector("details.menu[open]"),
  );
  // The line shows the side where the row comes.
  for (const [from, to, side, part] of [
    [1, 2, "over end", 0.8],
    [3, 2, "over", 0.2],
  ]) {
    await carry(setup, grip("s1", from), mark("s1", to), part, "hold");
    assert.equal(
      await page
        .locator(mark("s1", to))
        .evaluate((el) =>
          [...el.classList].filter((c) => c !== "erow").join(" "),
        ),
      side,
    );
    if (side === "over end")
      await page.screenshot({ path: join(args.out, "touch-navigation.png") });
    await setup.touch("touchCancel");
    await released(page);
  }
  await page.locator(grip("s1", 3)).tap();
  await page.locator("details.menu[open]").getByText("Выше").tap();
  await page.locator(grip("s1", 1)).focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 1, 2, 3],
  ]);
});

await test("a mouse moves the steps of a navigation to both sides", async (t) => {
  const setup = await opened(
    await open(t, { desktop: true }),
    "/author/guides/" + guide,
  );
  const { page } = setup;
  const steps = () =>
    page
      .locator('[data-row="s0"] .rtt')
      .evaluateAll((els) => els.map((el) => el.textContent.slice(-1)).join(""));
  const row = (n) => page.locator('[data-row="s0"]').nth(n);
  await row(0)
    .locator(".menu.hdl summary")
    .dragTo(row(2), {
      targetPosition: { x: 60, y: 45 },
    });
  assert.equal(await steps(), "231");
  await row(2)
    .locator(".menu.hdl summary")
    .dragTo(row(0), {
      targetPosition: { x: 60, y: 8 },
    });
  assert.equal(await steps(), "123");
});

await test("a choice in the filters keeps the focus on itself, whatever else is chosen", async (t) => {
  let wait = null;
  const setup = await opened(
    await open(t, { slow: () => wait }),
    "/courses/library",
  );
  const { page } = setup;
  await page.locator('[data-open-sheet="filters"]').click();
  const sheet = page.locator("#filters");
  const chosen = () =>
    page.evaluate(() => document.activeElement?.textContent?.trim());
  const pick = async (group, label, query) => {
    await sheet
      .locator(".fs", { hasText: group })
      .getByText(label, { exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((q) => location.search.includes(q), query);
  };
  await pick("Тип", "Видео", "type=video");
  assert.equal(await chosen(), "Видео");
  await pick("Доступ", "Бесплатные", "access=open");
  assert.equal(await chosen(), "Бесплатные");
  await pick("Мои материалы", "Сохранённые", "filter=saved");
  assert.equal(await chosen(), "Сохранённые");
  await pick("Курс", "Подкаст", "course=" + course);
  assert.equal(await chosen(), "Подкаст");
  // Tab goes on from the choice.
  await page.keyboard.press("Tab");
  assert.equal(await chosen(), "Все");
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement.closest(".fs").querySelector(".fl").textContent,
    ),
    "Доступ",
  );
  // A return to «Все» stays in its group.
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !location.search.includes("access"));
  assert.equal(await chosen(), "Все");
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement.closest(".fs").querySelector(".fl").textContent,
    ),
    "Доступ",
  );
  // So does a repeated choice of the same value.
  const again = page.waitForResponse(/courses\/library/);
  await sheet.getByText("Видео", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await again;
  await page.waitForFunction(() => document.activeElement !== document.body);
  assert.equal(await chosen(), "Видео");
  // A browser that does not focus a tapped link gets the focus on the choice.
  let release;
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Видео", { exact: true }).click();
  await page.evaluate(() => document.activeElement.blur());
  release();
  wait = null;
  await page.waitForFunction(
    () => document.activeElement?.textContent === "Видео",
  );
  // A reader who moved on while the list was loading stays where they are.
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Тексты", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await sheet.locator("[data-close-sheet]").focus();
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=text"));
  assert.match(await chosen(), /^Показать/);
  await page.screenshot({ path: join(args.out, "filters.png") });
  // The list arrives after the sheet was closed: the opener drawn again has the focus.
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Видео", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=video"));
  assert.equal(
    await page.evaluate(() =>
      document.activeElement.getAttribute("aria-label"),
    ),
    "Фильтры",
  );
  // Or the reader already types in the search.
  await page.locator('[data-open-sheet="filters"]').click();
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Тексты", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.locator(".search").pressSequentially("звук");
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=text"));
  await page.keyboard.type("!");
  assert.equal(await page.locator(".search").inputValue(), "звук!");
});
