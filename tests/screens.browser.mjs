// Pictures of the main screens for a reviewer: before and after a change, side by side.
// usage: node tests/screens.browser.mjs --out DIR [--before CHECKOUT] (after npm run build in both)
// It never judges a difference: the reviewer does.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { course, guide, id, learner, need, open, openCourse } from "./cabinet.fixture.mjs";

const pixelmatch = need("pixelmatch").default ?? need("pixelmatch");
const { PNG } = need("pngjs");
const { values: args } = parseArgs({
  options: { out: { type: "string" }, before: { type: "string" } },
});
const out = resolve(args.out);
const lives = [1, 2].map((n) => ({
  id: id(600 + n),
  courseId: null,
  title: "Разбор выпуска " + n,
  at: `2026-01-0${n}T10:00:00Z`,
  link: "https://example.test/live",
  version: 1,
  announced: true,
  started: true,
  materials: [id(400 + n)],
  remind: false,
}));
const reader = (path, options = {}) => ({ path, options });
const screens = {
  "главная": reader("/"),
  "главная клуба": reader("/", { membership: true }),
  "курсы": reader("/courses"),
  "программа": reader(`/courses/${learner}?published=1`),
  "урок": reader(`/courses/${learner}/lessons/${id(401)}`, { rich: true }),
  "ресурсы": reader("/courses/resources", { membership:true }),
  "знания": reader("/courses/library", { withTopics: true }),
  "эфиры": reader("/courses/live"),
  "кабинет": reader("/account"),
  "автор – обзор": { author: true, path: "/author" },
  "автор – воронка": { author: true, path: "/author/bot/funnels?source=tier" },
  "автор – подписчики": { author: true, path: "/author/bot/people" },
  "автор – карточка": { author: true, path: "/author/people?person=" + id(103) },
  "автор – набор": { author: true, path: "/author/waitlist" },
  "автор – клуб": { author: true, path: "/author/members" },
  "автор – программа": { author: true, path: "/author/courses/" + course },
  "автор – навигация": { author: true, path: "/author/guides/" + guide },
};
const views = [
  { name: "телефон", width: 390, height: 844, colorScheme: "light" },
  { name: "компьютер", width: 1280, height: 800, colorScheme: "light" },
  { name: "компьютер, тёмная", width: 1280, height: 800, colorScheme: "dark" },
];

async function shoot(folder, side) {
  // The fixture starts the web from the build of the current directory.
  process.chdir(folder);
  const pictures = {};
  const missing = [];
  for (const [screen, { path, author, options }] of Object.entries(screens)) {
    const cleanups = [];
    try {
      const t = { after: (done) => cleanups.push(done) };
      const setup = author
        ? await open(t, { desktop: true })
        : await openCourse(t, { lessonCards: true, ...options });
      if (!author) setup.state.lives = lives;
      const { page } = setup;
      for (const view of views) {
        if (author && view.colorScheme === "dark") continue;
        await page.setViewportSize({ width: view.width, height: view.height });
        await page.emulateMedia({ colorScheme: view.colorScheme, reducedMotion: "reduce" });
        await page.addInitScript(
          (theme) => localStorage.setItem("cabinet-theme", theme),
          view.colorScheme,
        );
        const target = author ? setup.web.url + path : path;
        const reply = await (author ? page.goto(target) : setup.go(target));
        if (!reply?.ok()) throw Error("HTTP " + reply?.status());
        await page.evaluate(() => document.fonts.ready);
        // On a computer the page scrolls inside the cabinet, so the window grows to its content.
        const height = await page.evaluate(() => {
          const inner = document.querySelector(".main > .view");
          return innerHeight + Math.max(0, inner ? inner.scrollHeight - inner.clientHeight : 0);
        });
        await page.setViewportSize({ width: view.width, height: Math.min(height, 4000) });
        const name = `${screen} · ${view.name}`;
        const file = `${side}/${name}.png`;
        await page.screenshot({ path: join(out, file), fullPage: true, animations: "disabled", caret: "hide" });
        pictures[name] = file;
      }
    } catch (error) {
      missing.push(`${side}: «${screen}» не снят: ${String(error).split("\n")[0].slice(0, 140)}`);
    } finally {
      for (const done of cleanups) await Promise.resolve(done()).catch(() => {});
    }
  }
  return { pictures, missing };
}
async function same(first, second) {
  const [a, b] = await Promise.all([first, second].map(async (f) => PNG.sync.read(await readFile(join(out, f)))));
  if (a.width !== b.width || a.height !== b.height) return false;
  return pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 }) === 0;
}

const here = process.cwd();
await Promise.all(["до", "после"].map((side) => mkdir(join(out, side), { recursive: true })));
const { pictures: after, missing } = await shoot(here, "после");
const old = args.before ? await shoot(resolve(here, args.before), "до") : { pictures: {}, missing: [] };
const before = old.pictures;
missing.push(...old.missing);
const rows = [];
for (const [name, file] of Object.entries(after))
  rows.push({ name, file, old: before[name], changed: !before[name] || !(await same(before[name], file)) });
rows.sort((a, b) => Number(b.changed) - Number(a.changed));
const text = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const image = (file) => (file ? `<img loading="lazy" src="${encodeURI(file)}">` : "<p>нет</p>");
await writeFile(
  join(out, "index.html"),
  `<!doctype html><meta charset="utf-8"><title>Экраны до и после</title><style>body{font:16px system-ui;margin:24px}section{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:0 0 40px}h2{grid-column:1/-1;margin:0}img{max-width:100%;border:1px solid #ccc}</style><h1>До и после</h1>${missing.map((line) => `<p><strong>${text(line)}</strong></p>`).join("")}${rows
    .map((r) => `<section><h2>${r.name}${r.changed ? "" : " – без изменений"}</h2>${image(r.old)}${image(r.file)}</section>`)
    .join("")}`,
);
const changed = rows.filter((r) => r.changed);
console.log(`\n### Экраны\n\nСнято: ${rows.length}, изменилось: ${changed.length}. Картинки лежат в артефакте interface, открой screens/index.html.\n`);
for (const line of missing) console.log(`- ${line}`);
for (const r of changed) console.log(`- ${r.name}`);
