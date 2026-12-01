// Record the buyer's return from an unpaid order on the synthetic design stand.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: Object.fromEntries(
    ["app", "fixture", "out", "tools"].map((name) => [
      name,
      { type: "string" },
    ]),
  ),
});
const { cookies, orders, offers, ids } = JSON.parse(
  await readFile(values.fixture, "utf8"),
);
const { chromium } = createRequire(join(values.tools, "package.json"))(
  "playwright",
);
await mkdir(values.out, { recursive: true });
const browser = await chromium.launch();
try {
  const size = { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport: size,
    recordVideo: { dir: values.out, size },
    locale: "ru-RU",
  });
  await context.addCookies(
    cookies.bought.split("; ").map((pair) => {
      const at = pair.indexOf("=");
      return {
        name: pair.slice(0, at),
        value: pair.slice(at + 1),
        url: values.app,
      };
    }),
  );
  const page = await context.newPage();
  const programme =
    values.app + "/courses/" + ids.courses.first + "?published=1";
  await page.goto(values.app + "/orders/" + orders.owned);
  await page.getByRole("heading", { name: "Курс уже твой" }).waitFor();
  assert.equal(await page.locator("form[data-order]").count(), 0);
  // Keep the two verified screens readable in the acceptance recording.
  await page.waitForTimeout(1000);
  await page.getByRole("link", { name: "Открыть курс" }).click();
  await page.waitForURL(programme);
  await page
    .getByRole("heading", { name: "Первый выпуск", exact: true })
    .first()
    .waitFor();
  await page.waitForTimeout(1000);
  await page.goto(values.app + "/offers/" + offers.first);
  assert.equal(page.url(), programme);
  await context.close();
} finally {
  await browser.close();
}
