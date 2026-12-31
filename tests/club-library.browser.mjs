// Named Chromium check on the task-owned light stand. Sessions stay in memory.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { chromium } from "./cabinet.fixture.mjs";

function fixture(script, input) {
  return execFileSync(
    "python3",
    [
      "-c",
      `
import sys,json
sys.path.insert(0,"tests")
from cabinet_fixture import account, expect, sql, output, status, web
role = ["docker", "exec", "-i", status["project"] + "-api-1", "node", "dist/apps/server/author.js"]
${script}`,
    ],
    { input, encoding: "utf8" },
  );
}
function cookies(value, url) {
  return value
    .split("; ")
    .map((s) => ({
      url,
      name: s.split("=")[0],
      value: s.slice(s.indexOf("=") + 1),
    }));
}
async function fit(page) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
}
for (const width of [390, 1280])
  test("club library author and member at " + width, async (t) => {
    const { web, email, author, member, course, mid } = JSON.parse(
      fixture(`
email,author=account()
_,member=account()
uid=expect(200,"account",session=member)[1]["accountId"]
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(gen_random_uuid(),:'u','club',gen_random_uuid(),now()+interval '1 month')",u=uid)
output(*role,"grant",data=email)
try:
    course=expect(200,"courses",dict(action="create", title="Пример курса"),author)[1]["id"]
    mid=expect(200,"courses",dict(action="addLesson",courseId=course,version=1,title="Совместная работа",text="Пример",publish=True),author)[1]["materialId"]
    expect(200,"courses",dict(action="publishProgramme",courseId=course,version=2),author)
    print(json.dumps(dict(web=web,email=email,author=author,member=member,course=course,mid=mid)))
except:
    output(*role,"revoke",data=email)
    raise
`),
    );
    t.after(() => {
      fixture('output(*role,"revoke",data=sys.stdin.read())', email);
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      locale: "ru-RU",
    });
    page.setDefaultTimeout(5000);
    const context = page.context();
    await context.addCookies(cookies(author, web));
    const bundle = JSON.parse(
      readFileSync("tests/fixtures/club-library.json", "utf8"),
    );
    bundle.id = "ui-" + randomUUID();
    bundle.title = "Рабочая неделя " + bundle.id.slice(-8);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const upload = async () => {
      await page
        .locator("input[type=file]")
        .setInputFiles({
          name: "case.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(bundle)),
        });
      await button("Проверить и сохранить").click();
      await page.locator("[data-preview] > details > summary").first().click();
      await page
        .locator("[data-preview]")
        .getByText("week/notes.txt", { exact: true })
        .waitFor();
    };
    assert.equal((await page.goto(web + "/author/club-library")).status(), 200);
    await upload();
    await fit(page);
    await button("Выпустить версию").click();
    await button("Снять с публикации").waitFor();
    await page.goto(web + "/author/courses/" + course + "/lessons/" + mid);
    await button("Добавить компонент клуба").click();
    const form = page.locator("#new-block");
    await form.locator("[name=component]").selectOption(bundle.id + "/review");
    await form.locator("textarea[name=text]").fill("Сверь выводы");
    await Promise.all([
      page.waitForEvent("domcontentloaded"),
      form.getByRole("button", { name: "Сохранить блок" }).click(),
    ]);
    await page.getByText("Сверь выводы", { exact: true }).first().waitFor();
    await fit(page);
  });
