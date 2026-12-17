// The author can edit a recording before buying personal club access.
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { assertRecording } from "./cases-edit.mjs";

const { values } = parseArgs({
  options: Object.fromEntries(
    ["app", "fixture", "out", "tools"].map((name) => [
      name,
      { type: "string" },
    ]),
  ),
});
const { cookies, ids } = JSON.parse(await readFile(values.fixture, "utf8"));
const { chromium } = createRequire(join(values.tools, "package.json"))(
  "playwright",
);
await mkdir(values.out, { recursive: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "ru-RU",
  });
  await context.addCookies(
    cookies.author.split("; ").map((pair) => {
      const at = pair.indexOf("=");
      return {
        name: pair.slice(0, at),
        value: pair.slice(at + 1),
        url: values.app,
      };
    }),
  );
  const page = await context.newPage();
  await page.goto(values.app + "/author/guides/" + ids.edit.navigation);
  await assertRecording(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: join(values.out, "before-purchase.png"),
    fullPage: true,
    animations: "disabled",
  });
} finally {
  await browser.close();
}
