// Named Chromium check on the task-owned light stand. Sessions stay in memory.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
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
  return value.split("; ").map((s) => ({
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
    const { web, email, author, member, course, mid, memberEmail } = JSON.parse(
      fixture(`
email,author=account()
memberEmail,member=account()
uid=expect(200,"account",session=member)[1]["accountId"]
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(gen_random_uuid(),:'u','club',gen_random_uuid(),now()+interval '1 month')",u=uid)
output(*role,"grant",data=email)
try:
    course=expect(200,"courses",dict(action="create", title="Пример курса"),author)[1]["id"]
    mid=expect(200,"courses",dict(action="addLesson",courseId=course,version=1,title="Совместная работа",text="Пример",publish=True),author)[1]["materialId"]
    expect(200,"courses",dict(action="publishProgramme",courseId=course,version=2),author)
    print(json.dumps(dict(web=web,email=email,author=author,member=member,memberEmail=memberEmail,course=course,mid=mid)))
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
      await page.locator("input[type=file]").setInputFiles({
        name: "case.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(bundle)),
      });
      await button("Проверить и сохранить").click();
      await page.waitForURL(
        (u) => u.searchParams.get("version") === bundle.version,
      );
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
    const firstEdition = page.url();
    bundle.version = "1.3.0";
    await upload();
    await button("Выпустить версию").click();
    await button("Снять с публикации").waitFor();
    await page.goto(firstEdition);
    await button("Выпустить версию").click();
    await button("Снять с публикации").waitFor();
    bundle.version = "1.2.0";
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
    const api = async (path, body) => {
      const response = await context.request.post(web + "/api/v1/" + path, {
        headers: { Origin: web },
        data: body,
      });
      assert.equal(response.status(), 200);
      return response.json();
    };
    const { publication } = await api("materials", {
      action: "read",
      materialId: mid,
    });
    await api("courses", {
      action: "publishLessons",
      lessons: [
        {
          materialId: mid,
          version: publication.version,
          visibility: {
            open: true,
            expectedGeneration: publication.generation,
          },
        },
      ],
    });
    await context.clearCookies();
    await page.goto(web + "/lessons/" + mid);
    assert.doesNotMatch(
      await page.content(),
      new RegExp("Сверь выводы|" + bundle.id),
    );
    await context.addCookies(cookies(member, web));
    await page.goto(web + "/lessons/" + mid);
    const target = "/club-library/set/" + bundle.id + "/review";
    await page.locator('a[href="' + target + '"]').click();
    await page.waitForURL(web + target);
    await fit(page);
    await page.goto(web + "/courses/resources");
    await page.locator('a[href="/club-library"]:visible').first().click();
    await page
      .getByRole("searchbox", { name: "Поиск по библиотеке" })
      .fill(bundle.title);
    await page
      .getByRole("searchbox", { name: "Поиск по библиотеке" })
      .press("Enter");
    await page.locator('a[href="' + target + '"]').click();
    const part = page.getByRole("combobox", { name: "Что взять" });
    await part.selectOption("");
    assert.equal(await page.locator("[data-included] li").count(), 6);
    await part.selectOption("review");
    assert.equal(await page.locator("[data-included] li").count(), 3);
    const mode = page.getByRole("combobox", { name: "Задача" });
    for (const key of ["setup", "explain", "diagnose", "update"]) {
      await mode.selectOption(key);
      await page
        .locator("[data-steps] .cl-text")
        .filter({ hasText: bundle.components[0].instructions[key] })
        .first()
        .waitFor();
    }
    await page.getByRole("checkbox", { name: /Диаграмма/ }).check();
    await page.getByRole("combobox", { name: "Задача" }).selectOption("adapt");
    await fit(page);
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      }),
    );
    await button("Скопировать все инструкции").click();
    await page.waitForFunction(() =>
      window.copied?.includes("Сопоставьте поля"),
    );
    const text = await page.evaluate(() => window.copied);
    assert.match(text, /Шкала/);
    assert.doesNotMatch(text, /Повестка/);
    await button("Скопировать поручение").click();
    await page.waitForFunction(() => window.copied?.includes("--selection-id"));
    const task = await page.evaluate(() => window.copied);
    assert.doesNotMatch(task, /secret|authorization|cookie/i);
    assert.ok(task.includes(web + "/club-client.py.sha256"));
    assert.match(task, /отдельн/);
    const [, origin, selectionId, digest] = task.match(
      /--origin (\S+) --selection-id=([\w-]+) --sha256 ([a-f0-9]{64})/,
    );
    assert.equal(origin, web);
    const dir = mkdtempSync(join(tmpdir(), "library-"));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const bytes = Buffer.from(
      await (await fetch(web + "/club-client.py")).arrayBuffer(),
    );
    const checksum = (
      await (await fetch(web + "/club-client.py.sha256")).text()
    ).trim();
    assert.equal(createHash("sha256").update(bytes).digest("hex"), checksum);
    assert.deepEqual(bytes, readFileSync("apps/web/assets/club-client.py"));
    writeFileSync(join(dir, "club-client.py"), bytes, { flag: "wx" });
    for (const action of ["deny", "cancel", "approve"]) {
      const client = spawn(
        "python3",
        [
          "-I",
          "club-client.py",
          "--origin",
          origin,
          "--selection-id=" + selectionId,
          "--sha256",
          digest,
          "--output",
          "new",
        ],
        { cwd: dir },
      );
      const end = once(client, "exit");
      try {
        const lines = createInterface({ input: client.stdout })[
          Symbol.asyncIterator
        ]();
        const href = (await lines.next()).value;
        const code = (await lines.next()).value.split(" ").at(-1);
        assert.ok(href.startsWith(web + "/club-library/confirm/"));
        if (action === "approve") {
          await context.clearCookies();
          await page.goto(href);
          assert.equal(new URL(page.url()).pathname, "/account");
          await button("Получить код по почте").click();
          await page.locator("#email").fill(memberEmail);
          await button("Получить код").click();
          await page.locator("#code").waitFor();
          const otp = fixture(
            `
from urllib.request import urlopen
import re,time
address=sys.stdin.read()
base=status["mailboxUrl"]+"/api/v1/"
for _ in range(50):
    with urlopen(base+"messages",timeout=3) as response:
        messages=[m for m in json.load(response)["messages"] if any(x["Address"]==address for x in m["To"])]
    if len(messages)>1:
        with urlopen(base+"message/"+messages[0]["ID"],timeout=3) as response:
            print(re.search(r"\\b\\d{6}\\b",json.load(response)["Text"]).group())
        break
    time.sleep(.1)
`,
            memberEmail,
          ).trim();
          await page.locator("#code").fill(otp);
          await page.waitForURL(href);
        } else await page.goto(href);
        await fit(page);
        assert.match(await page.locator("main").innerText(), /Шкала/);
        if (action === "approve") {
          await page
            .getByLabel("Код из клиента")
            .fill(code === "000000" ? "000001" : "000000");
          await button("Разрешить один раз").click();
          await page.getByText(/Код не подошёл/).waitFor();
          await page.getByLabel("Код из клиента").fill(code);
          await button("Разрешить один раз").click();
          await page
            .getByText("Получение разрешено", { exact: false })
            .first()
            .waitFor();
        } else {
          await button(
            action === "deny" ? "Отказать" : "Отменить запрос",
          ).click();
          await page
            .getByText(
              action === "deny" ? "В выдаче отказано." : "Запрос отменён.",
              { exact: true },
            )
            .waitFor();
        }
        assert.equal((await end)[0], action === "approve" ? 0 : 1);
      } finally {
        if (client.exitCode === null) client.kill();
      }
    }
    const snapshot = readFileSync(join(dir, "new/bundle.json"));
    assert.equal(createHash("sha256").update(snapshot).digest("hex"), digest);
    assert.deepEqual(
      JSON.parse(snapshot).components.map((c) => c.id),
      ["notes", "summary", "review", "chart", "scale"],
    );
    assert.equal(
      readFileSync(join(dir, "new/files/week/chart.txt"), "utf8"),
      bundle.components.find((c) => c.id === "chart").files[0].data,
    );
    await page.goto(web + target);
    await page.locator("[data-included] li").first().waitFor();
    fixture(
      `
uid=expect(200,"account",session=sys.stdin.read())[1]["accountId"]
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE kind='club' AND account_id=:'u'",u=uid)
`,
      member,
    );
    await button("Скопировать все инструкции").click();
    await page.getByText(/Доступ закрыт/).waitFor();
    for (const path of [target, "/club-library?q=" + bundle.id]) {
      const reply = await page.goto(web + path);
      assert.equal(reply.status(), 403);
      assert.ok(!(await page.content()).includes(bundle.title));
    }
    await context.clearCookies();
    await context.addCookies(cookies(author, web));
    await page.goto(firstEdition);
    await button("Снять с публикации").click();
    await button("Выпустить версию").waitFor();
  });
