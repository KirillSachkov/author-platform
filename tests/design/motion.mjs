// Movement of the application beside the same movement of the design.
// Every running animation is held at the same moment on both sides, photographed and compared;
// names, durations, delays, curves and frames are compared as data.
// usage: node tests/design/motion.mjs --app URL --fixture FILE --out DIR [--only TEXT]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { openReference, prepareReference } from "./reference.mjs";
import { motions } from "./motions.mjs";

const { values: args } = parseArgs({
  options: {
    app: { type: "string" },
    fixture: { type: "string" },
    out: { type: "string" },
    only: { type: "string", default: "" },
    tools: { type: "string", default: process.env.DESIGN_TOOLS ?? "." },
  },
});
const need = createRequire(join(args.tools, "package.json"));
const { chromium } = need("playwright");
const { PNG } = need("pngjs");
const pixelmatch = (await import(need.resolve("pixelmatch"))).default;
const fixture = JSON.parse(await readFile(args.fixture, "utf8"));
await mkdir(args.out, { recursive: true });

// Reads what is moving under the chosen element, then holds it.
const inspect = async ({ selector }) => {
  const moving = document
    .getAnimations()
    .filter((a) => !selector || a.effect?.target.closest(selector));
  window.__moving = moving;
  for (const a of moving) a.pause();
  await Promise.all(moving.map((a) => a.ready));
  return moving
    .map((a) => {
      const t = a.effect.getComputedTiming();
      return JSON.stringify({
        target: (
          a.effect.target.getAttribute("class") ?? a.effect.target.tagName
        ).split(" ")[0],
        pseudo: a.effect.pseudoElement ?? "",
        name: a.animationName ?? "transition " + a.transitionProperty,
        duration: t.duration,
        delay: t.delay,
        iterations: t.iterations === Infinity ? "infinite" : t.iterations,
        easing: a.animationName
          ? getComputedStyle(a.effect.target, a.effect.pseudoElement)
              .animationTimingFunction
          : t.easing,
        fill: t.fill,
      });
    })
    .sort();
};
const hold = (time) => {
  for (const a of window.__moving)
    a.currentTime = Math.min(time, a.effect.getComputedTiming().endTime - 0.01);
  return new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
};
const browser = await chromium.launch();
const report = [];
for (const item of motions(fixture)) {
  if (args.only && !new RegExp(args.only).test(item.name)) continue;
  const entry = {
    name: item.name,
    screen: item.screenName,
    action: item.action,
    width: item.width,
    frames: [],
  };
  try {
    for (const reduced of [false, true]) {
      const settings = {
        deviceScaleFactor: 1,
        locale: "ru-RU",
        timezoneId: "Europe/Moscow",
        reducedMotion: reduced ? "reduce" : "no-preference",
        colorScheme: "light",
        viewport: { width: item.width, height: item.height ?? 844 },
      };
      const [refContext, appContext] = await Promise.all([
        browser.newContext(settings),
        browser.newContext(settings),
      ]);
      if (item.role)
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
      await prepareReference(ref, item, fixture, "light");
      const app = await appContext.newPage();
      await app.route(
        /kinescope\.io|\/playback\//,
        () => new Promise(() => {}),
      );
      await app.goto(args.app + item.route, { waitUntil: "load" });
      await app.evaluate(() => document.fonts.ready);
      await app.waitForTimeout(500);
      await ref.waitForTimeout(300);
      const sides = [];
      for (const [side, page] of [
        ["design", ref],
        ["application", app],
      ]) {
        await item.trigger(page, side);
        sides.push(
          await page.evaluate(inspect, {
            selector: item.whole ? "" : item.scope,
          }),
        );
      }
      if (reduced) {
        entry.reduced = {
          design: sides[0],
          application: sides[1],
          equal: sides.every((list) =>
            list.every((a) => JSON.parse(a).duration < 0.1),
          ),
        };
      } else {
        entry.design = sides[0];
        entry.application = sides[1];
        entry.equal =
          JSON.stringify(sides[0]) === JSON.stringify(sides[1]) &&
          (sides[0].length > 0 || Boolean(item.still));
        const box = item.clip ?? {
          x: 0,
          y: 0,
          width: item.width,
          height: item.height ?? 844,
        };
        const strip = new PNG({
          width: box.width * 3,
          height: box.height * item.times.length,
        });
        for (const [row, time] of item.times.entries()) {
          const shots = [];
          for (const page of [ref, app]) {
            await page.evaluate(hold, time);
            shots.push(
              PNG.sync.read(
                await page.screenshot({ clip: box, caret: "hide" }),
              ),
            );
          }
          const diff = new PNG({ width: box.width, height: box.height });
          const changed = pixelmatch(
            shots[0].data,
            shots[1].data,
            diff.data,
            box.width,
            box.height,
            { threshold: 0.1 },
          );
          [shots[0], shots[1], diff].forEach((png, i) =>
            PNG.bitblt(
              png,
              strip,
              0,
              0,
              box.width,
              box.height,
              i * box.width,
              row * box.height,
            ),
          );
          entry.frames.push({
            time,
            changed,
            percent: Number(
              ((100 * changed) / (box.width * box.height)).toFixed(3),
            ),
          });
        }
        entry.image = item.name + ".png";
        await writeFile(join(args.out, entry.image), PNG.sync.write(strip));
        if (item.lasts)
          entry.lasts = {
            design: await item.lasts(ref, "design"),
            application: await item.lasts(app, "application"),
          };
      }
      await refContext.close();
      await appContext.close();
    }
  } catch (error) {
    entry.error = String(error).slice(0, 300);
  }
  report.push(entry);
  console.log(
    entry.name,
    entry.error ??
      `${entry.equal ? "same" : "DIFFERENT"} reduced:${entry.reduced?.equal ? "same" : "DIFFERENT"} frames ${entry.frames.map((f) => f.time + "ms=" + f.changed).join(" ")}${entry.lasts ? " lasts " + JSON.stringify(entry.lasts) : ""}`,
  );
  if (!entry.equal && !entry.error)
    console.log(
      "  design",
      entry.design?.join(" ").slice(0, 600),
      "\n  app   ",
      entry.application?.join(" ").slice(0, 600),
    );
}
await browser.close();
await writeFile(join(args.out, "motion.json"), JSON.stringify(report, null, 1));
