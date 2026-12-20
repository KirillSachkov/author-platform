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
const { default: pixelmatch } = need("pixelmatch");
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
const hold = async (time) => {
  const frame = () =>
    new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  // Two different values in a row reach the compositor even when it ran ahead.
  for (const shift of [8, 0]) {
    for (const a of window.__moving)
      a.currentTime = Math.min(
        time + shift,
        a.effect.getComputedTiming().endTime - 0.01,
      );
    await frame();
  }
};
// Text smoothing depends on the compositing layer of a machine, not on the interface.
// A held layer reaches the picture after a frame or two: two equal photographs in a row.
async function steady(page, clip) {
  let last;
  for (let turn = 0; turn < 8; turn++) {
    const shot = await page.screenshot({ clip, caret: "hide" });
    if (last?.equals(shot)) break;
    last = shot;
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  }
  return PNG.sync.read(last);
}
const browser = await chromium.launch({
  args: ["--disable-lcd-text", "--font-render-hinting=none"],
});
const accepted = JSON.parse(
  await readFile(new URL("./accepted-layouts.json", import.meta.url)),
);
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
      const revised = accepted.motions.includes(item.name);
      const catalogue = accepted.catalogue.motions.includes(item.name);
      const origin = catalogue
        ? process.env.DESIGN_CATALOGUE_WEB
        : process.env.DESIGN_ACCEPTED_WEB;
      const revision = catalogue
        ? accepted.catalogue.revision
        : accepted.revision;
      const applicationPage = async (context, origin) => {
        if (item.role)
          await context.addCookies(
            fixture.cookies[item.role].split("; ").map((pair) => {
              const at = pair.indexOf("=");
              return {
                name: pair.slice(0, at),
                value: pair.slice(at + 1),
                url: origin,
              };
            }),
          );
        const page = await context.newPage();
        await page.route(
          /kinescope\.io|\/playback\//,
          () => new Promise(() => {}),
        );
        const response = await page.goto(origin + item.route, {
          waitUntil: "load",
        });
        if (!response?.ok())
          throw Error("Screen returned HTTP " + response?.status());
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500);
        return page;
      };
      const ref = revised
        ? await applicationPage(refContext, origin)
        : await openReference(refContext, item);
      if (!revised) await prepareReference(ref, item, fixture, "light");
      const app = await applicationPage(appContext, args.app);
      entry.reference = revised ? revision : "canvas";
      const sides = [];
      for (const [side, page] of [
        [revised ? "accepted" : "design", ref],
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
        const boxOf = (page) =>
          item.clipTo
            ? page.evaluate((selector) => {
                const r = document
                  .querySelector(selector)
                  .getBoundingClientRect();
                return {
                  x: Math.max(0, Math.round(r.x) - 8),
                  y: Math.max(0, Math.round(r.y) - 8),
                  width: Math.ceil(r.width) + 16,
                  height: Math.ceil(r.height) + 16,
                };
              }, item.clipTo)
            : (item.clip ?? {
                x: 0,
                y: 0,
                width: item.width,
                height: item.height ?? 844,
              });
        // The first photograph settles the held layers.
        for (const page of [ref, app]) {
          await page.evaluate(hold, item.times[0]);
          await page.screenshot();
        }
        const boxes = [await boxOf(ref), await boxOf(app)];
        const box = boxes[0];
        entry.boxes = boxes;
        const strip = new PNG({
          width: box.width * 3,
          height: box.height * item.times.length,
        });
        for (const [row, time] of item.times.entries()) {
          const shots = [];
          for (const [index, page] of [ref, app].entries()) {
            await page.evaluate(hold, time);
            shots.push(
              await steady(page, {
                ...boxes[index],
                width: box.width,
                height: box.height,
              }),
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
      if (item.after) await item.after(app);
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
// The direction of a step comes from what the reader really did.
const journeys = [];
if (!args.only) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "ru-RU",
  });
  await context.addCookies(
    fixture.cookies.member.split("; ").map((pair) => {
      const at = pair.indexOf("=");
      return {
        name: pair.slice(0, at),
        value: pair.slice(at + 1),
        url: args.app,
      };
    }),
  );
  const page = await context.newPage();
  await page.goto(args.app + "/courses");
  const entered = () =>
    page.evaluate(
      () =>
        ["fwd", "bwd"].find((c) =>
          document.querySelector(".view").classList.contains(c),
        ) ?? "section",
    );
  const step = async (action, expected, go) => {
    await page.evaluate(() => {
      window.journeyFinished = false;
      document.addEventListener(
        "cabinet:visit",
        () => {
          window.journeyFinished = true;
        },
        { once: true },
      );
    });
    await go();
    await page.waitForFunction(() => window.journeyFinished);
    const actual = await entered();
    journeys.push({ action, expected, actual, equal: actual === expected });
    console.log("journey", action, expected, actual);
  };
  await step("открыть курс", "fwd", async () => {
    await page.click(".ccard");
    await page.waitForURL("**/courses/*-*");
  });
  await step("назад в шапке", "bwd", async () => {
    await page.click("[data-back]");
    await page.waitForURL("**/courses");
  });
  await step("смена раздела", "section", async () => {
    await page.click(".nav a[href='/courses/library']");
    await page.waitForURL("**/library");
  });
  await step("назад в браузере", "bwd", async () => {
    await page.goBack();
    await page.waitForURL("**/courses");
  });
  await step("вперёд в браузере", "fwd", async () => {
    await page.goForward();
    await page.waitForURL("**/library");
  });
  await context.close();
}
await browser.close();
await writeFile(
  join(args.out, "motion.json"),
  JSON.stringify({ motions: report, journeys }, null, 1),
);
