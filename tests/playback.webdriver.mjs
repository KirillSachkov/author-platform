// The same blocked start in the shipping browsers, including Safari on macOS.
// Install selenium-webdriver in BROWSER_TOOLS, outside the application.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { gesturePlayer, videoLesson } from "./playback.fixture.mjs";

const need = createRequire(join(process.env.BROWSER_TOOLS, "package.json"));
const { Builder, By, until } = need("selenium-webdriver");
const browser = process.argv[2];
assert.ok(["safari", "chrome", "edge", "firefox"].includes(browser));

await test(
  browser + " plays a protected lesson with a gesture inside the player",
  async (t) => {
    const { url, state } = await videoLesson(t);
    const builder = new Builder().forBrowser(browser);
    if (browser !== "safari") {
      const { Options } = need("selenium-webdriver/" + browser);
      builder.withCapabilities(new Options().addArguments("--headless"));
    }
    const driver = await builder.build();
    t.after(() => driver.quit());
    const caps = await driver.getCapabilities();
    t.diagnostic(caps.get("browserName") + " " + caps.get("browserVersion"));
    await driver.manage().window().setRect({ width: 1280, height: 900 });
    await driver.get(url);
    await driver
      .manage()
      .addCookie({ name: "session", value: "subscriber", path: "/" });
    await driver.navigate().refresh();
    const locate = (selector) =>
      driver.wait(until.elementLocated(By.css(selector)), 10000);
    await locate("[data-visit-ready]");
    assert.equal(state.permits, 0);
    // Safari WebDriver has no network routing. Supply only the external SDK at
    // its script boundary, leaving the built page and all HTTP calls intact.
    await driver.executeScript(`
    const append = document.head.append.bind(document.head);
    document.head.append = (...nodes) => {
      const script = nodes[0];
      if (script.src !== "https://player.kinescope.io/latest/iframe.player.js")
        return append(...nodes);
      document.head.append = append;
      (${gesturePlayer})();
      script.dispatchEvent(new Event("load"));
    };
  `);
    await (await locate("[data-video-cover] button")).click();
    await locate("[data-video-cover][hidden]");
    await driver.switchTo().frame(await locate(".video iframe"));
    const button = await locate("button");
    await driver.wait(until.elementTextIs(button, "Начать с 30"), 5000);
    await button.click();
    await driver.switchTo().defaultContent();
    await locate('[data-saved="35.0"]');
    assert.deepEqual(state, { permits: 1, saved: [35] });
  },
);
