// Screens of the running application beside the same screens of the design.
// usage: node tests/design/compare.mjs --app URL --fixture FILE --out DIR [--only TEXT]
// The reference is drawn by the design's own runtime and is never adjusted to the application:
// it only receives the same synthetic content, role, theme and window.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    app: { type: "string" },
    fixture: { type: "string" },
    out: { type: "string" },
    cases: { type: "string", default: "./cases.mjs" },
    only: { type: "string", default: "" },
    tools: { type: "string", default: process.env.DESIGN_TOOLS ?? "." },
  },
});
const { cases } = await import(new URL(args.cases, import.meta.url));
const need = createRequire(join(args.tools, "package.json"));
const { chromium } = need("playwright");
const { PNG } = need("pngjs");
const pixelmatch = (await import(need.resolve("pixelmatch"))).default;
const root = new URL("../../", import.meta.url).pathname;
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
const fonts = `<style>@font-face{font-family:Manrope;src:url("/manrope.ttf");font-weight:200 800;font-display:block}@font-face{font-family:"JetBrains Mono";src:url("/jetbrains-mono.ttf");font-weight:100 800;font-display:block}</style>`;
const boards = new Map();
async function board(name) {
  if (!boards.has(name)) {
    const file = join(tmpdir(), `design-${process.pid}-${name}.html`);
    execFileSync("python3", [
      join(root, "design/tools/qa/build.py"),
      join(root, `design/canvas/project/${name}.dc.html`),
      file,
    ]);
    const html = await readFile(file, "utf8");
    boards.set(
      name,
      html.replace(/<link rel="stylesheet"[^>]*fonts\.googleapis[^>]*>/, fonts),
    );
  }
  return boards.get(name);
}
const origin = "http://design.test";
const shot = { animations: "disabled", caret: "hide" };

async function referencePage(context, item) {
  const page = await context.newPage();
  let html = await board(item.board);
  for (const [from, to] of item.text ?? []) html = html.replaceAll(from, to);
  await page.route(origin + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(".ttf"))
      return route.fulfill({
        contentType: "font/ttf",
        body: await readFile(join(root, "apps/web/assets", path)),
      });
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
  });
  await page.goto(origin + "/", { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function reference(page, item, width, height, theme) {
  await page.setViewportSize({ width, height });
  const prepared = await page.evaluate(
    async ({ source, width, theme, data }) => {
      const prepare = new Function("return " + source)();
      return (await prepare({ width, theme, data })) ?? null;
    },
    { source: item.prepare.toString(), width, theme, data: { ...fixture, ...item.data } },
  );
  return prepared;
}
const summary = [];
const browser = await chromium.launch();
await mkdir(args.out, { recursive: true });
for (const item of cases(fixture)) {
  if (args.only && !new RegExp(args.only).test(item.name)) continue;
  const settings = { deviceScaleFactor: 1, reducedMotion: "no-preference", locale: "ru-RU", timezoneId: "Europe/Moscow" };
  const refContext = await browser.newContext(settings);
  const appContext = await browser.newContext(settings);
  if (item.role && fixture.cookies[item.role])
    await appContext.addCookies(
      fixture.cookies[item.role].split("; ").map((pair) => {
        const at = pair.indexOf("=");
        return { name: pair.slice(0, at), value: pair.slice(at + 1), url: args.app };
      }),
    );
  const ref = await referencePage(refContext, item);
  const app = await appContext.newPage();
  // The provider stays silent, so a lesson keeps its own cover; its refusal is a separate case.
  await app.route(/kinescope\.io|\/playback\//, (route) =>
    item.videoFails ? route.abort() : new Promise(() => {}),
  );
  for (const width of item.widths)
    for (const theme of item.themes ?? ["light", "dark"]) {
      const base = width < 700 ? 844 : width < 1200 ? (width === 844 ? 390 : width === 1024 ? 768 : 1024) : width >= 1800 ? 1000 : width >= 1400 ? 900 : 800;
      const name = `${item.name}-${width}-${theme}`;
      try {
        const size = await reference(ref, item, width, base, theme);
        // The low landscape layout depends on the window height itself.
        const height = width === 844 ? base : Math.max(base, size?.height ?? base);
        await ref.setViewportSize({ width, height });
        await reference(ref, item, width, height, theme);
        await ref.waitForTimeout(60);
        await app.setViewportSize({ width, height });
        await app.emulateMedia({ colorScheme: theme });
        const reply = await app.goto(args.app + item.route, { waitUntil: "load" });
        await app.evaluate(() => document.fonts.ready);
        if (item.act) await item.act(app, fixture);
        await app.waitForTimeout(item.wait ?? 120);
        const box = { x: 0, y: 0, width, height };
        const expected = PNG.sync.read(await ref.screenshot({ clip: box, ...shot }));
        const actual = PNG.sync.read(await app.screenshot({ clip: box, ...shot }));
        const diff = new PNG({ width, height });
        const changed = pixelmatch(expected.data, actual.data, diff.data, width, height, { threshold: 0.1 });
        const trio = new PNG({ width: width * 3, height });
        for (const [i, png] of [expected, actual, diff].entries())
          PNG.bitblt(png, trio, 0, 0, width, height, i * width, 0);
        await writeFile(join(args.out, name + ".png"), PNG.sync.write(trio));
        summary.push({ name, screen: item.name, width, theme, role: item.role ?? "guest", route: item.route, status: reply.status(), height, changed, percent: Number(((100 * changed) / (width * height)).toFixed(3)), difference: item.difference ?? null });
      } catch (error) {
        summary.push({ name, screen: item.name, width, theme, error: String(error).slice(0, 160) });
      }
      const last = summary.at(-1);
      console.log(last.error ? `${name} ERROR ${last.error}` : `${name} ${last.percent}% ${last.changed}px h${last.height}`);
    }
  await refContext.close();
  await appContext.close();
}
await browser.close();
await writeFile(join(args.out, "summary.json"), JSON.stringify(summary, null, 1));
