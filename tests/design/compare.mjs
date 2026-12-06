// Screens of the running application beside the same screens of the design.
// usage: node tests/design/compare.mjs --app URL --fixture FILE --out DIR [--set learner|buyer|edit|admin] [--only TEXT]
// The reference is drawn by the design's own runtime and is never adjusted to the application:
// it only receives the same synthetic content, role, theme and window.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cases as learner } from "./cases.mjs";
import { cases as buyer } from "./cases-buyer.mjs";
import { cases as edit } from "./cases-edit.mjs";
import { cases as admin } from "./cases-admin.mjs";
import { openReference, prepareReference } from "./reference.mjs";

const { values: args } = parseArgs({
  options: {
    app: { type: "string" },
    fixture: { type: "string" },
    out: { type: "string" },
    set: { type: "string", default: "learner" },
    only: { type: "string", default: "" },
    tools: { type: "string", default: process.env.DESIGN_TOOLS ?? "." },
  },
});
const cases = { learner, buyer, edit, admin }[args.set];
const need = createRequire(join(args.tools, "package.json"));
const { chromium } = need("playwright");
const { PNG } = need("pngjs");
const { default: pixelmatch } = need("pixelmatch");
process.env.DESIGN_APP = args.app;
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
const shot = { animations: "disabled", caret: "hide" };

async function reference(page, item, width, height, theme) {
  await page.setViewportSize({ width, height });
  return prepareReference(page, item, fixture, theme);
}
const painted = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
// A screen is ready when its fonts, pictures and late parts are on it.
async function settled(page, item) {
  if (item.ready) await page.waitForSelector(item.ready);
  await page.waitForFunction(
    () =>
      document.fonts.status === "loaded" &&
      [...document.images].every((i) => i.complete) &&
      [...document.querySelectorAll("[data-community]")].every(
        (n) => n.dataset.rendered !== undefined,
      ),
  );
  await page.evaluate(() =>
    (
      document.querySelector(".nv-top:not(.solo) > .main > .view") ?? window
    ).scrollTo(0, 0),
  );
  if (item.wait) await page.waitForTimeout(item.wait);
  await painted(page);
}
const summary = [];
// Text smoothing depends on the compositing layer of a machine, not on the interface.
const browser = await chromium.launch({
  args: ["--disable-lcd-text", "--font-render-hinting=none"],
});
await mkdir(args.out, { recursive: true });
for (const item of cases(fixture)) {
  if (args.only && !new RegExp(args.only).test(item.name)) continue;
  const settings = {
    deviceScaleFactor: 1,
    reducedMotion: "no-preference",
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
  };
  const refContext = await browser.newContext(settings);
  const appContext = await browser.newContext(settings);
  if (item.role && fixture.cookies[item.role])
    await appContext.addCookies(
      fixture.cookies[item.role].split("; ").map((pair) => {
        const at = pair.indexOf("=");
        return {
          name: pair.slice(0, at),
          value: pair.slice(at + 1),
          url: args.app,
        };
      }),
    );
  const ref = await openReference(refContext, item);
  const app = await appContext.newPage();
  // Both sides are compared in a chosen theme.
  await app.addInitScript(() =>
    localStorage.setItem(
      "cabinet-theme",
      matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    ),
  );
  // The provider stays silent, so a lesson keeps its own cover; its refusal is a separate case.
  await app.route(/kinescope\.io|\/playback\//, (route) =>
    item.videoFails ? route.abort() : new Promise(() => {}),
  );
  for (const width of item.widths)
    for (const theme of item.themes ?? ["light", "dark"]) {
      const base =
        width < 700
          ? 844
          : width < 1200
            ? width === 844
              ? 390
              : width === 1024
                ? 768
                : 1024
            : width >= 1800
              ? 1000
              : width >= 1400
                ? 900
                : 800;
      const name = `${item.name}-${width}-${theme}`;
      try {
        const load = async () => {
          const reply = await app.goto(args.app + item.route, {
            waitUntil: "load",
          });
          await app.evaluate(() => document.fonts.ready);
          if (item.act) await item.act(app, fixture);
          await settled(app, item);
          return reply;
        };
        const size = await reference(ref, item, width, base, theme);
        await app.setViewportSize({ width, height: base });
        await app.emulateMedia({ colorScheme: theme });
        await load();
        const own = await app.evaluate(() => {
          const workspace = document.querySelector(
            ".nv-top:not(.solo) > .main > .view",
          );
          if (!workspace?.offsetHeight)
            return document.documentElement.scrollHeight;
          const zoom =
            workspace.getBoundingClientRect().height / workspace.offsetHeight;
          return (
            innerHeight +
            Math.ceil((workspace.scrollHeight - workspace.clientHeight) * zoom)
          );
        });
        // The picture is as tall as the taller side, so no tail of a page is left out.
        // The low landscape layout depends on the window height itself.
        const height =
          width === 844 ? base : Math.max(base, size?.height ?? base, own);
        await ref.setViewportSize({ width, height });
        await reference(ref, item, width, height, theme);
        await painted(ref);
        await app.setViewportSize({ width, height });
        const reply = await load();
        const box = { x: 0, y: 0, width, height };
        const expected = PNG.sync.read(
          await ref.screenshot({ clip: box, ...shot }),
        );
        const actual = PNG.sync.read(
          await app.screenshot({ clip: box, ...shot }),
        );
        const diff = new PNG({ width, height });
        const changed = pixelmatch(
          expected.data,
          actual.data,
          diff.data,
          width,
          height,
          { threshold: 0.1 },
        );
        const trio = new PNG({ width: width * 3, height });
        for (const [i, png] of [expected, actual, diff].entries())
          PNG.bitblt(png, trio, 0, 0, width, height, i * width, 0);
        await writeFile(join(args.out, name + ".png"), PNG.sync.write(trio));
        summary.push({
          name,
          screen: item.name,
          width,
          theme,
          board: item.board,
          role: item.role ?? "guest",
          route: item.route,
          status: reply.status(),
          height,
          changed,
          percent: Number(((100 * changed) / (width * height)).toFixed(3)),
          difference: item.difference ?? null,
        });
      } catch (error) {
        summary.push({
          name,
          screen: item.name,
          width,
          theme,
          error: String(error).slice(0, 160),
        });
      }
      const last = summary.at(-1);
      console.log(
        last.error
          ? `${name} ERROR ${last.error}`
          : `${name} ${last.percent}% ${last.changed}px h${last.height}`,
      );
    }
  await refContext.close();
  await appContext.close();
}
await browser.close();
await writeFile(
  join(args.out, "summary.json"),
  JSON.stringify(summary, null, 1),
);
