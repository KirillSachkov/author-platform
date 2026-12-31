// Named Chromium check on the task-owned light stand. Sessions stay in memory.
import JSZip from "jszip";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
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
from cabinet_fixture import cookie
if sql("SELECT count(*) FROM identity.author WHERE user_id='local-author'")=="1":
    email=None
    author=cookie(expect(200,"auth/local-role",dict(role="author"))[0])
else:
    email,author=account()
memberEmail,member=account()
uid=expect(200,"account",session=member)[1]["accountId"]
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(gen_random_uuid(),:'u','club',gen_random_uuid(),now()+interval '1 month')",u=uid)
if email: output(*role,"grant",data=email)
try:
    course=expect(200,"courses",dict(action="create", title="Пример курса"),author)[1]["id"]
    mid=expect(200,"courses",dict(action="addLesson",courseId=course,version=1,title="Совместная работа",text="Пример",publish=True),author)[1]["materialId"]
    expect(200,"courses",dict(action="publishProgramme",courseId=course,version=2),author)
    if ${width} == 1280:
        from materials_fixture import READY_VIDEO
        expect(200,"materials",dict(action="append",materialId=mid,body=dict(kind="video",text="Запись")),author)
        sql(READY_VIDEO,id=mid,project="00000000-0000-4000-8000-000000000034",seconds=5)
        expect(200,"materials",dict(action="append",materialId=mid,body=dict(kind="text",style="paragraph",text="После записи")),author)
    print(json.dumps(dict(web=web,email=email,author=author,member=member,memberEmail=memberEmail,course=course,mid=mid)))
except:
    if email: output(*role,"revoke",data=email)
    raise
`),
    );
    if (email)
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
    await page.route("https://**/*", (route) => route.abort());
    const context = page.context();
    await context.addCookies(cookies(author, web));
    const bundle = JSON.parse(
      readFileSync("tests/fixtures/club-library.json", "utf8"),
    );
    bundle.id = "ui-" + randomUUID();
    bundle.title = "Рабочая неделя " + bundle.id.slice(-8);
    const reviewed = bundle.components.find((c) => c.id === "review");
    reviewed.overview = {
      summary: "Выдели важные решения и сверь их с записями перед встречей.",
      diagram: {
        kind: "flow",
        nodes: ["Заметки", "Сводка", "Разбор"],
        caption: "От записей к выводам",
      },
      repository: "https://example.org/review",
      website: "https://example.org/guide",
    };
    const offer = "/offers/00000000-0000-4000-8000-000000000001";
    const addressForSale = "https://example.org" + offer;
    const guideUrl = "https://example.org/offers/guide";
    const setup = reviewed.instructions.setup;
    const unusual = "https://example.org/doc(v1)?token=private";
    reviewed.instructions.setup += " " + unusual + " date +%Y/%m/%d";
    reviewed.examples.push(
      "Сверь итог " +
        offer +
        " " +
        guideUrl +
        " https://example.org/O'Reilly?token=synthetic",
    );
    const intro = bundle.components.find(
      (c) => c.id === (width === 390 ? "chart" : "summary"),
    );
    intro.title = bundle.title;
    intro.overview = {
      ...reviewed.overview,
      summary: "Система для встречи",
      repository: undefined,
    };
    intro.instructions.setup += " Разбери записи к встрече.";
    intro.examples.push("Записи разобраны " + addressForSale);
    bundle.collections[0].purpose += " " + offer;
    bundle.collections[0].title += " " + bundle.id.slice(-8);
    bundle.collections.push(
      ...["Сводка дня", "Подготовка встречи", "Работа со шкалой"].map(
        (title, i) => ({ ...bundle.collections[1], id: "set-" + i, title }),
      ),
    );
    const skill =
      "---\nname: Weekly\ndescription: Собрать итоги встречи\n---\nPrivate instructions";
    reviewed.files.push({
      path: "sample/SKILL.md",
      data: skill,
      sha256: createHash("sha256").update(skill).digest("hex"),
    });
    if (width === 390) delete bundle.introComponentId;
    const source =
      '</pre><img src="https://invalid.example.org/trace"><script>window.injected=true</script>\n' +
      unusual;
    reviewed.files.push({
      path: "week/examples/check.mjs",
      data: source,
      sha256: createHash("sha256").update(source).digest("hex"),
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const shots = async (name) => {
      if (!process.env.CLUB_LIBRARY_EVIDENCE) return;
      for (const detail of ["dark", "light"]) {
        await page.evaluate(
          (detail) =>
            document.dispatchEvent(
              new CustomEvent("cabinet-theme", { detail }),
            ),
          detail,
        );
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: join(
            process.env.CLUB_LIBRARY_EVIDENCE,
            name + "-" + width + "-" + detail + ".png",
          ),
          animations: "disabled",
        });
      }
    };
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
    await button(
      width === 1280
        ? "Добавить компонент клуба под видео"
        : "Добавить компонент клуба",
    ).click();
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
      assert.equal(
        response.status(),
        200,
        response.ok() ? undefined : (await response.json()).error,
      );
      return response.json();
    };
    const createResource = async (title) => {
      const saved = await api("courses/resources", {
        action: "saveResource",
        draft: {
          title,
          type: "Шаблон",
          topics: ["Обучение"],
          url: addressForSale,
          tip: "Заметки " + offer,
          instruction: guideUrl + " " + addressForSale,
          example: "Проверка " + title + " " + addressForSale,
          description: "Подготовить заметки для встречи.",
        },
      });
      return api("courses/resources", {
        action: "publishResource",
        id: saved.id,
        version: saved.version,
      });
    };
    const plan = await createResource("План обсуждения");
    const privatePlan = await createResource("Другая встреча");
    const { publication, draft } = await api("materials", {
      action: "read",
      materialId: mid,
    });
    if (width === 1280)
      assert.deepEqual(
        draft.blocks.slice(-3).map((b) => b.body.kind),
        ["video", "clubComponent", "text"],
      );
    await api("materials", {
      action: "append",
      materialId: mid,
      body: {
        kind: "resource",
        resourceId: plan.id,
        text: "Заполни перед встречей",
      },
    });
    const latest = await api("materials", { action: "read", materialId: mid });
    const publish = {
      action: "publishLessons",
      lessons: [
        {
          materialId: mid,
          version: latest.publication.version,
          showResourcesToGuests: true,
          visibility: {
            open: true,
            expectedGeneration: publication.generation,
          },
        },
      ],
    };
    if (width === 1280) {
      // The light stand has no video provider. Use the existing synthetic provider for this publication.
      fixture(
        `
from pathlib import Path
payload=sys.stdin.read()
raw=output("docker","exec","-i","-w","/app/dist/apps",status["project"]+"-api-1",
    "node","--input-type=module","-e",Path("tests/video-provider-fixture.mjs").read_text(),data=payload)
assert json.loads(raw)["code"]==200
`,
        JSON.stringify({
          cookie: author,
          command: publish,
          project: "00000000-0000-4000-8000-000000000034",
        }),
      );
    } else await api("courses", publish);
    await context.clearCookies();
    await page.goto(web + "/lessons/" + mid);
    assert.doesNotMatch(
      await page.content(),
      new RegExp("Сверь выводы|" + bundle.id),
    );
    await page
      .getByRole("link", { name: "План обсуждения", exact: true })
      .click();
    await page.waitForURL((u) => u.pathname.endsWith(plan.id));
    await page.getByText("Заполни перед встречей", { exact: true }).waitFor();
    assert.equal(
      (await page.locator("[data-example]").innerText()).trim(),
      "Проверка План обсуждения",
    );
    assert.equal(await page.locator("[data-link]").count(), 0);
    assert.ok(
      !(await page.locator(".rs-detail").textContent()).includes(offer),
    );
    const captureCopy = () =>
      page.evaluate(() =>
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (text) => {
              window.copied = text;
            },
          },
        }),
      );
    await captureCopy();
    await button("Скопировать пример").click();
    await page.waitForFunction(() =>
      window.copied?.includes("Проверка План обсуждения"),
    );
    assert.ok(!(await page.evaluate(() => window.copied)).includes(offer));
    await button("Скопировать для агента").click();
    await page.waitForFunction(() =>
      window.copied?.includes("Справочные сведения"),
    );
    const download = page.waitForEvent("download");
    await button("Скачать всё").click();
    const exported = readFileSync(await (await download).path(), "utf8");
    assert.equal(await page.evaluate(() => window.copied), exported);
    assert.ok(exported.includes(guideUrl));
    assert.ok(!exported.includes(offer));
    assert.equal(await page.locator("[data-agent]").textContent(), exported);
    const guestPage = page.url();
    const forged = await context.request.get(
      guestPage.replace(plan.id, privatePlan.id),
    );
    assert.equal(forged.status(), 404);
    assert.ok(!(await forged.text()).includes("Другая встреча"));
    await fit(page);
    await context.addCookies(cookies(author, web));
    for (const r of [plan, privatePlan])
      await api("courses/resources", {
        action: "hideResource",
        id: r.id,
        version: r.version,
      });
    await context.clearCookies();
    await button("Скачать всё").click();
    await page.getByText(/Не удалось подтвердить доступ/).waitFor();
    assert.equal((await page.reload()).status(), 404);
    assert.ok(!(await page.content()).includes("Проверка План обсуждения"));
    await context.addCookies(cookies(member, web));
    await page.goto(web + "/lessons/" + mid);
    const target = "/club-library/set/" + bundle.id + "/review";
    await page.locator('a[href^="' + target + '?"]').click();
    await page.waitForURL(
      (u) => u.pathname === target && u.searchParams.get("lesson") === mid,
    );
    await page.getByText("Сверь выводы", { exact: true }).waitFor();
    assert.equal(
      (
        await context.request.get(page.url().replace("/review?", "/notes?"))
      ).status(),
      404,
    );
    const archive = async (whole) => {
      const event = page.waitForEvent("download");
      await button("Скачать всё").click();
      const zip = await JSZip.loadAsync(
        readFileSync(await (await event).path()),
      );
      assert.equal(
        await zip.file("files/week/examples/check.mjs").async("string"),
        source,
      );
      assert.equal(!!zip.file("files/week/chart.txt"), whole);
      const readme = await zip.file("README.txt").async("string");
      assert.ok(!readme.includes(offer) && !readme.includes("?token="));
      assert.ok(readme.includes("date +%Y/%m/%d"));
      const manifest = JSON.parse(
        await zip.file("bundle.json").async("string"),
      );
      assert.ok(
        manifest.components
          .find((c) => c.id === "review")
          .instructions.setup.includes(unusual),
      );
      assert.deepEqual(
        manifest.components.map((c) => c.id),
        bundle.components.slice(0, whole ? 6 : 3).map((c) => c.id),
      );
    };
    const opened = [];
    const leaks = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/file")) opened.push(r.postDataJSON().path);
      if (r.url().includes("invalid.example.org")) leaks.push("request");
    });
    page.on("console", (m) => {
      if (m.text().includes("invalid.example.org")) leaks.push("console");
    });
    assert.ok(!(await page.content()).includes("invalid.example.org"));
    const keyboardOpen = async (name, focus) => {
      await button(name).press("Enter");
      await button(focus).waitFor();
      assert.ok(
        await button(focus).evaluate((el) => el === document.activeElement),
        focus,
      );
    };
    await keyboardOpen("week", "examples");
    await keyboardOpen("Файлы", "week");
    await keyboardOpen("week", "examples");
    assert.equal(await button("chart.txt").count(), 0);
    await keyboardOpen("examples", "check.mjs");
    assert.deepEqual(opened, []);
    await button("check.mjs").click();
    const pre = page.locator("[data-files] pre, .rs-files pre");
    await pre.waitFor();
    assert.equal(await pre.textContent(), source);
    assert.equal(await pre.locator("*").count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.deepEqual(leaks, []);
    assert.deepEqual(opened, ["week/examples/check.mjs"]);
    await keyboardOpen("week", "examples");
    await button("notes.txt").click();
    await pre.waitFor();
    assert.equal(await pre.textContent(), bundle.components[0].files[0].data);
    assert.ok(!(await page.content()).includes("invalid.example.org"));
    await button("Файлы").click();
    await button("week").click();
    await archive(false);
    await fit(page);
    const selections = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/select")) selections.push(r.postDataJSON());
    });
    const preview = async () => {
      const count = selections.length;
      const more = button("Ещё действия");
      await more.press("Enter");
      assert.equal(await more.getAttribute("aria-expanded"), "true");
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Текст для агента" });
      await dialog.waitFor();
      assert.match(
        await dialog.innerText(),
        /команда с идентификатором появятся при копировании/,
      );
      const text = await dialog.locator("[data-agent]").innerText();
      assert.doesNotMatch(
        text,
        /--selection-id|python3 -I|secret|authorization|cookie|00000000-0000-4000-8000-000000000001/i,
      );
      assert.equal(selections.length, count);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await more.evaluate((el) => el === document.activeElement));
      return text;
    };
    const copy = async () => {
      assert.equal(await page.locator(".rs-detail details").count(), 0);
      assert.ok(
        await page
          .locator(".rs-lead")
          .evaluate(
            (el) =>
              el.getBoundingClientRect().top <
              document.querySelector(".rs-toolbar").getBoundingClientRect().top,
          ),
      );
      const draft = await preview();
      const count = selections.length;
      assert.equal(
        await page.locator("#cl-choice select,#cl-choice input").count(),
        0,
      );
      assert.equal(await page.locator("#cl-choice button").count(), 1);
      await captureCopy();
      await button("Скопировать для агента").click();
      await page.waitForFunction(() =>
        window.copied?.includes("--selection-id"),
      );
      const task = await page.evaluate(() => window.copied);
      assert.equal(selections.length, count + 1);
      assert.equal(
        draft.split("Только если нужны файлы")[0],
        task.split("Только если нужны файлы")[0],
      );
      assert.doesNotMatch(
        task,
        /secret|authorization|cookie|Сопоставьте поля/i,
      );
      assert.ok(!task.includes(offer));
      for (const rule of [
        "цель",
        "Для справки",
        "разрешение на чтение проекта",
        "отдельное разрешение на получение файлов",
        web + "/club-client.py.sha256",
        "--bundle=" + bundle.id + "@" + bundle.version,
      ])
        assert.ok(task.includes(rule), rule);
      return task;
    };
    const direct = await copy();
    assert.ok(direct.includes(guideUrl));
    assert.match(direct, /--component=review/);
    assert.match(direct, /Сверь выводы/);
    assert.doesNotMatch(direct, /ВЫБОР|invalid.example.org/);
    await page.locator(".rs-mark").click();
    await page.locator('.rs-mark[aria-pressed="true"]').waitFor();
    assert.ok(direct.includes(setup) && direct.includes("date +%Y/%m/%d"));
    assert.ok(!direct.includes("?token="));
    assert.doesNotMatch(direct, /--whole|agenda|chart/);
    assert.equal(
      await page
        .locator(
          "[data-included] .rs-parts:first-of-type li, [data-included] .rs-parts:nth-of-type(2) li",
        )
        .count(),
      3,
    );
    if (width === 1280) {
      const errors = [];
      const record = (message) => {
        if (
          /InvalidStateError|Transition was aborted|ViewTransition opt-in disabled/i.test(
            message,
          )
        )
          errors.push(message);
      };
      page.on("pageerror", (error) => record(error.toString()));
      page.on("console", (msg) => record(msg.text()));
      await page
        .locator('a[href="/courses/resources"]:visible')
        .first()
        .click();
      await page.waitForURL(web + "/courses/resources");
      await page.waitForLoadState("networkidle");
      assert.deepEqual(errors, []);
    } else await page.goto(web + "/courses/resources");
    const special = [intro.id, bundle.guideComponentId].map(
      (id) => "/club-library/set/" + bundle.id + "/" + id,
    );
    for (const url of special) {
      await page.goto(web + url);
      await page.locator(".rs-mark").click();
      await page.locator('.rs-mark[aria-pressed="true"]').waitFor();
    }
    await page.goto(web + "/courses/resources?filter=saved");
    for (const url of special)
      assert.equal(await page.locator('a[href^="' + url + '?"]').count(), 1);
    const counter = page.locator(
      'a[href="/courses/resources?filter=saved"] :is([data-resource-count],.fmc):visible',
    );
    assert.equal(await counter.first().innerText(), "3");
    assert.equal(await page.locator('a[href^="' + target + '?"]').count(), 1);
    await page.goto(web + "/courses/resources");
    const search = page.getByRole("searchbox", { name: "Поиск ресурсов" });
    await search.fill(bundle.title + " " + reviewed.examples[0].split(" ")[1]);
    await search.press("Enter");
    await page.waitForURL((u) =>
      u.searchParams.get("q")?.startsWith(bundle.title + " "),
    );
    assert.ok(await page.locator('a[href^="' + target + '?"]').count());
    await search.fill(bundle.title);
    await search.press("Enter");
    await page.waitForURL((u) => u.searchParams.get("q") === bundle.title);
    assert.equal(
      await page.getByRole("link", { name: bundle.title, exact: true }).count(),
      1,
    );
    assert.equal(
      await page.locator('#materials a[href*="/agenda"]').count(),
      0,
    );
    assert.ok(!(await page.content()).includes("invalid.example.org"));
    await fit(page);
    const shelf = page.locator(".rs-collections");
    const count = await shelf.locator("a").count();
    const expand = button("Все подборки (" + count + ")");
    await expand.waitFor();
    assert.equal(
      await shelf.locator("a:visible").count(),
      width === 390 ? 2 : 5,
    );
    assert.ok(
      (await page.locator("#materials").innerText()).includes(
        "Скилл · Пайплайн",
      ),
    );
    await shots("catalogue");
    assert.ok(
      await shelf
        .locator("#rs-sets")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await expand.click();
    assert.equal(await shelf.locator("a:visible").count(), count);
    await shots("expanded");
    await button("Свернуть").click();
    await expand.click();
    await button("Скиллы").click();
    await page.waitForURL((u) => u.searchParams.get("group") === "skills");
    await button("Пайплайны").click();
    await page.waitForURL(
      (u) => u.searchParams.get("group") === "skills,pipelines",
    );
    assert.ok(await page.locator('#materials a[href*="/review"]').count());
    assert.equal(await page.locator('#materials a[href*="/chart"]').count(), 0);
    const first = shelf.getByRole("link", {
      name: bundle.collections[0].title,
      exact: true,
    });
    await first.scrollIntoViewIfNeeded();
    const scroll = () =>
      page.locator(".main > .view").evaluate((el) => el.scrollTop);
    const before = await scroll();
    await first.click();
    await page.waitForURL((u) =>
      u.pathname.endsWith("/" + bundle.id + "/" + bundle.version + "/reading"),
    );
    await fit(page);
    await page
      .locator(".rs-grid")
      .getByRole("link", { name: "Разбор", exact: true })
      .waitFor();
    assert.equal(
      await page.locator('[data-included] a[href*="/review"]').count(),
      1,
    );
    await shots("collection");
    const address = page.url();
    await page
      .locator(".rs-grid")
      .getByRole("link", { name: "Разбор", exact: true })
      .click();
    await page.getByRole("link", { name: "Назад к подборке" }).click();
    await page.waitForURL(address);
    assert.equal(
      (
        await context.request.get(address.replace("/1.2.0/", "/1.3.0/"))
      ).status(),
      404,
    );
    assert.ok(!(await page.content()).includes("Private instructions"));
    await archive(false);
    const collectionTask = await copy();
    assert.match(collectionTask, /--collection=reading/);
    assert.doesNotMatch(
      collectionTask,
      /--whole|--component|agenda|chart|ВЫБОР/,
    );
    await page.locator("a[data-return]").first().click();
    await button("Свернуть").waitFor();
    assert.equal(await search.inputValue(), bundle.title);
    assert.equal(await button("Скиллы").getAttribute("aria-pressed"), "true");
    assert.equal(
      await button("Пайплайны").getAttribute("aria-pressed"),
      "true",
    );
    assert.ok(Math.abs((await scroll()) - before) < 4);
    await button("Все").click();
    await page.waitForURL((u) => !u.searchParams.has("group"));
    await page
      .locator('a[href^="/club-library/set/' + bundle.id + '?"]')
      .first()
      .click();
    await fit(page);
    await page.getByText("Система для встречи", { exact: true }).waitFor();
    await button("week").waitFor();
    assert.equal(await button("week").locator("small").innerText(), "7 файлов");
    assert.ok(
      (await page.locator(".rs-facts").innerText()).includes("8 файлов"),
    );
    await shots("bundle");
    assert.equal(
      await page
        .getByRole("link", { name: /Памятка комплекта/ })
        .getAttribute("href"),
      "/club-library/set/" + bundle.id + "/agenda" + new URL(page.url()).search,
    );
    assert.ok(
      await page.locator("[data-included] .rs-parts").first().isVisible(),
    );
    await page.getByRole("link", { name: "Полный состав (6)" }).click();
    assert.ok(
      await page
        .locator("[data-included] h2")
        .evaluate((el) => el === document.activeElement),
    );
    await page.getByText("Собрать итоги встречи", { exact: true }).waitFor();
    await page.locator("[data-included]").scrollIntoViewIfNeeded();
    await shots("composition");
    await page
      .getByText("Собрать итоги встречи", { exact: true })
      .scrollIntoViewIfNeeded();
    await shots("skills");
    await archive(true);
    const task = await copy();
    for (const c of bundle.components)
      for (const label of [c.title, c.purpose, c.id, c.version, ...c.required])
        assert.ok(task.includes(label));
    assert.match(task, /--whole/);
    for (const hint of [intro.instructions.setup, "Записи разобраны"])
      assert.equal(task.split(hint).length - 1, width === 390 ? 0 : 1);
    assert.match(task, /Основа набора – notes, summary, review, agenda/);
    assert.match(task, /Дополнения – chart, scale/);
    const command = task
      .split("\n")
      .find((line) => line.startsWith("python3 -I club-client.py "));
    const args = command.split(" ");
    assert.equal(args.shift(), "python3");
    assert.equal(args.pop(), "--whole");
    assert.doesNotMatch(task, /ВЫБОР|--component=ID|invalid.example.org/);
    for (const c of bundle.components)
      assert.ok(task.includes("--component=" + c.id));
    assert.equal(args[3], web);
    assert.deepEqual(args.slice(-2), ["--output", "./club-new"]);
    let digest;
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
    for (const action of [
      "deny",
      "cancel",
      "whole",
      "single",
      "collection",
      "approve",
    ]) {
      const approve = ["approve", "whole", "single", "collection"].includes(
        action,
      );
      const full = ["deny", "whole"].includes(action);
      const one = ["cancel", "single", "collection"].includes(action);
      const run = action === "approve" ? dir : mkdtempSync(join(dir, "case-"));
      if (run !== dir) writeFileSync(join(run, "club-client.py"), bytes);
      const exact = (action === "collection" ? collectionTask : direct)
        .split("\n")
        .find((line) => line.startsWith("python3 -I club-client.py "))
        .split(" ")
        .slice(1);
      const client = spawn(
        "python3",
        one
          ? exact
          : full
            ? command.split(" ").slice(1)
            : [...args, "--component=review", "--component=chart"],
        { cwd: run },
      );
      const end = once(client, "exit");
      try {
        const lines = createInterface({ input: client.stdout })[
          Symbol.asyncIterator
        ]();
        const href = (await lines.next()).value;
        const code = (await lines.next()).value.split(" ").at(-1);
        digest = (await lines.next()).value.split(" ").at(-1);
        assert.match(digest, /^[0-9a-f]{64}$/);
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
        assert.equal(
          await page.locator("#cl-confirm").getAttribute("data-hash"),
          digest,
        );
        assert.equal(
          await page.locator(".cl-card li").count(),
          full ? 6 : one ? 3 : 5,
        );
        const shown = await page.locator("main").innerText();
        if (action === "collection")
          assert.ok(shown.includes(bundle.collections[0].title));
        assert.equal(shown.includes("Шкала"), !one);
        assert.equal(shown.includes("agenda"), full);
        if (approve) {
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
        assert.equal((await end)[0], approve ? 0 : 1);
        if (approve && action !== "approve") {
          const payload = readFileSync(join(run, "club-new/bundle.json"));
          assert.equal(
            createHash("sha256").update(payload).digest("hex"),
            digest,
          );
          assert.deepEqual(
            JSON.parse(payload).components.map((c) => c.id),
            bundle.components.slice(0, full ? 6 : 3).map((c) => c.id),
          );
          assert.equal(
            readFileSync(
              join(run, "club-new/files/week/examples/check.mjs"),
              "utf8",
            ),
            source,
          );
        }
      } finally {
        if (client.exitCode === null) client.kill();
      }
    }
    const snapshot = readFileSync(join(dir, "club-new/bundle.json"));
    assert.equal(createHash("sha256").update(snapshot).digest("hex"), digest);
    assert.deepEqual(
      JSON.parse(snapshot).components.map((c) => c.id),
      ["notes", "summary", "review", "chart", "scale"],
    );
    assert.equal(
      readFileSync(join(dir, "club-new/files/week/chart.txt"), "utf8"),
      bundle.components.find((c) => c.id === "chart").files[0].data,
    );
    await page.goto(web + target);
    await page.getByRole("link", { name: "Полный состав (3)" }).click();
    assert.ok(
      await page
        .locator("[data-included] h2")
        .evaluate((el) => el === document.activeElement),
    );
    await page
      .locator(
        "[data-included] .rs-parts:first-of-type li, [data-included] .rs-parts:nth-of-type(2) li",
      )
      .first()
      .waitFor();
    await button("week").click();
    await keyboardOpen("examples", "check.mjs");
    await button("check.mjs").waitFor();
    fixture(
      `
uid=expect(200,"account",session=sys.stdin.read())[1]["accountId"]
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE kind='club' AND account_id=:'u'",u=uid)
`,
      member,
    );
    await button("Ещё действия").click();
    await button("Текст для агента").click();
    await page
      .locator(".rs-detail > [role=status]")
      .filter({ hasText: /Не удалось подтвердить доступ/ })
      .waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await button("check.mjs").click();
    await page
      .locator(".rs-files")
      .getByText(/Доступ закрыт/)
      .waitFor();
    assert.ok(!(await page.content()).includes("invalid.example.org"));
    await button("Скачать всё").click();
    await page
      .locator(".rs-detail > [role=status]")
      .filter({ hasText: /Доступ закрыт/ })
      .waitFor();
    await button("Скопировать для агента").click();
    await page
      .locator(".rs-detail > [role=status]")
      .filter({ hasText: /Доступ закрыт/ })
      .waitFor();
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

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readdirSync } from "node:fs";

for (const width of [390, 1280])
  test("club library member MCP at " + width, { timeout: 60000 }, async (t) => {
    const { web, member, author, email } = JSON.parse(
      fixture(`
from cabinet_fixture import cookie
if sql("SELECT count(*) FROM identity.author WHERE user_id='local-author'")=="1":
    email=None
    author=cookie(expect(200,"auth/local-role",dict(role="author"))[0])
else:
    email,author=account()
_,member=account()
uid=expect(200,"account",session=member)[1]["accountId"]
sql("INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES(gen_random_uuid(),:'u','club',gen_random_uuid(),now()+interval '1 month')",u=uid)
if email: output(*role,"grant",data=email)
print(json.dumps(dict(web=web,email=email,author=author,member=member)))
`),
    );
    if (email)
      t.after(() => {
        fixture('output(*role,"revoke",data=sys.stdin.read())', email);
      });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      locale: "ru-RU",
    });
    const errors = [];
    page.on("pageerror", () => errors.push("page"));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push("console");
    });
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.status());
    });
    page.setDefaultTimeout(5000);
    await page.route("https://**/*", (route) => route.abort());
    const context = page.context();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(web + "/club-library/mcp");
    assert.equal(new URL(page.url()).pathname, "/account");
    await context.addCookies(cookies(member, web));
    await page.goto(web + "/club-library");
    await page.locator('a[href="/club-library/mcp"]:visible').first().click();
    await page.waitForURL(web + "/club-library/mcp");
    await fit(page);
    const home = mkdtempSync(join(tmpdir(), "library-mcp-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const file = join(home, "club-mcp.mjs");
    const download = async (path) => {
      const res = await fetch(web + path, { redirect: "error" });
      assert.equal(res.status, 200);
      return Buffer.from(await res.arrayBuffer());
    };
    const bytes = await download("/club-mcp.mjs");
    const hash = createHash("sha256").update(bytes).digest("hex");
    assert.equal(
      hash,
      (await download("/club-mcp.mjs.sha256")).toString().trim(),
    );
    assert.equal(
      hash,
      readFileSync("dist/browser/club-mcp.mjs.sha256", "utf8").trim(),
    );
    writeFileSync(file, bytes);
    async function pair() {
      await button("Создать запрос").click();
      const command = page.locator("[data-connect]");
      await command.waitFor();
      await fit(page);
      if (process.env.CLUB_MCP_EVIDENCE)
        await page.screenshot({
          path: join(
            process.env.CLUB_MCP_EVIDENCE,
            "connect-" + width + ".png",
          ),
        });
      const args = (await command.innerText()).split(" ");
      assert.deepEqual(args.slice(0, 4), [
        "node",
        "club-mcp.mjs",
        "connect",
        web,
      ]);
      const child = spawn(process.execPath, args.slice(1), {
        env: { HOME: home },
        cwd: home,
      });
      const end = once(child, "exit");
      try {
        const lines = createInterface({ input: child.stdout })[
          Symbol.asyncIterator
        ]();
        assert.equal((await lines.next()).value, page.url());
        const code = (await lines.next()).value.split(" ").at(-1);
        assert.ok(/^\d{6}$/.test(code));
        await page.getByLabel("Код с устройства").fill(code);
        await button("Разрешить чтение").click();
        assert.equal((await end)[0], 0);
      } finally {
        if (child.exitCode === null) child.kill();
      }
      await page.reload();
      await page.getByText("Подключено", { exact: true }).waitFor();
      await fit(page);
    }
    await pair();
    if (process.env.CLUB_MCP_EVIDENCE)
      await page.screenshot({
        path: join(process.env.CLUB_MCP_EVIDENCE, "active-" + width + ".png"),
      });
    const client = new Client({ name: "club-library-test", version: "1" });
    t.after(() => client.close());
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [file, "serve", web],
        cwd: home,
        env: { HOME: home },
      }),
    );
    const call = (name, input) => client.callTool({ name, arguments: input });
    const ok = async (name, input) => {
      const response = await call(name, input);
      assert.ok(!response.isError, name);
      return JSON.parse(response.content[0].text);
    };
    const refused = async (name, input) => {
      const response = await call(name, input);
      assert.ok(response.isError, name);
      assert.ok(!JSON.stringify(response).includes("notes.txt"));
    };
    await refused("club", { command: { action: "bundles" } });
    await refused("author_context", {});
    const bundle = JSON.parse(
      readFileSync("tests/fixtures/club-library.json", "utf8"),
    );
    bundle.id = "sdk-" + randomUUID();
    const key = { id: bundle.id, version: bundle.version };
    const authorCall = async (input) => {
      const res = await fetch(web + "/api/v1/courses/club-library/author", {
        method: "POST",
        headers: {
          Cookie: author,
          Origin: web,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      });
      assert.equal(res.status, 200);
    };
    const files = bundle.components[0].files;
    const digest = (data) => createHash("sha256").update(data).digest("hex");
    for (let i = 0; i < 4; i++) {
      const data = "x".repeat(i < 3 ? 128 * 1024 : 1);
      files.push({ path: "large/" + i + ".txt", data, sha256: digest(data) });
    }
    files.at(-1).data += "y".repeat(
      512 * 1024 - Buffer.byteLength(JSON.stringify(bundle)),
    );
    files.at(-1).sha256 = digest(files.at(-1).data);
    await authorCall({ action: "uploadBundle", bundle });
    const query = { query: bundle.id + " ЗАМЕТКИ" };
    assert.deepEqual((await ok("club_search", query)).bundles, []);
    await refused("club_inspect", key);
    await authorCall({ action: "publishBundle", ...key, expectedRevision: 0 });
    assert.equal((await ok("club_search", query)).bundles[0].id, key.id);
    const outline = await ok("club_inspect", key);
    assert.equal(outline.components.length, 6);
    assert.deepEqual(outline.collections, bundle.collections);
    assert.deepEqual(outline.components[0].tags, bundle.components[0].tags);
    const collection = {
      ...key,
      filesApproved: true,
      choice: { collectionId: "reading" },
    };
    const subset = await ok("club_get", collection);
    assert.deepEqual(
      subset.components.map((c) => c.id),
      ["notes", "summary", "review"],
    );
    assert.deepEqual(subset.collections, [bundle.collections[0]]);
    for (const change of [
      { whole: true },
      { components: ["notes"] },
      { collectionId: "missing" },
    ])
      await refused("club_get", {
        ...collection,
        choice: { ...collection.choice, ...change },
      });
    assert.ok(!JSON.stringify(outline).includes("notes.txt"));
    assert.match(client.getInstructions(), /цель/);
    await refused("club_get", { ...key, choice: { whole: true } });
    await refused("club_get", {
      ...key,
      filesApproved: true,
      choice: { optional: [] },
    });
    const all = await ok("club_get", {
      ...key,
      filesApproved: true,
      choice: { whole: true },
    });
    assert.equal(Buffer.byteLength(JSON.stringify(all)), 512 * 1024);
    assert.ok(isDeepStrictEqual(all, bundle));
    const input = { ...key, choice: { components: ["review"] } };
    const oneTime = await context.request.post(
      web + "/api/v1/courses/club-library/select",
      {
        headers: { Origin: web },
        data: { ...key, componentId: "review" },
      },
    );
    assert.equal(oneTime.status(), 200);
    const ticket = await fetch(web + "/api/v1/courses/club-library/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        selectionId: (await oneTime.json()).selectionId,
        choice: input.choice,
      }),
    });
    assert.equal(ticket.status, 200);
    const selected = await ok("club_get", { ...input, filesApproved: true });
    assert.equal(
      digest(JSON.stringify(selected)),
      (await ticket.json()).sha256,
    );
    assert.deepEqual(
      selected.components.map((c) => c.id),
      ["notes", "summary", "review"],
    );
    await refused("club_get", {
      ...key,
      filesApproved: true,
      choice: { components: ["unknown"] },
    });
    const previous = {
      ...key,
      components: selected.components.map(({ id, version, files }) => ({
        id,
        version,
        files: files.map(({ path, sha256 }) => ({ path, sha256 })),
      })),
    };
    const next = { id: key.id, version: "2.0.0" };
    const newer = structuredClone(bundle);
    newer.version = next.version;
    newer.components[0].version = "2.0.0";
    const changed = newer.components[0].files[0];
    changed.data = "updated";
    changed.sha256 = digest(changed.data);
    await authorCall({ action: "uploadBundle", bundle: newer });
    await authorCall({ action: "publishBundle", ...next, expectedRevision: 1 });
    await refused("club_inspect", key);
    await refused("club_compare", { ...input, previous });
    await refused("club_get", { ...input, filesApproved: true });
    const diff = await ok("club_compare", { ...input, ...next, previous });
    assert.deepEqual(diff.components.changed, ["notes"]);
    assert.deepEqual(diff.files.changed, ["week/notes.txt"]);
    for (const name of ["agenda", "chart", "scale", "updated"])
      assert.ok(!JSON.stringify(diff).includes(name));
    await authorCall({ action: "hideBundle", ...next, expectedRevision: 2 });
    await refused("club_compare", { ...input, ...next, previous });
    assert.deepEqual((await ok("club_search", query)).bundles, []);
    assert.deepEqual(readdirSync(home), [".club-library-mcp", "club-mcp.mjs"]);
    if (width === 390) {
      await button("Отозвать доступ").click();
      await page
        .getByText("Нет активных подключений.", { exact: true })
        .waitFor();
      await refused("club_search", query);
    } else {
      fixture(
        `
uid=expect(200,"account",session=sys.stdin.read())[1]["accountId"]
sql("UPDATE access_purchase_rights SET expires_at=now() WHERE kind='club' AND account_id=:'u'",u=uid)
`,
        member,
      );
      await refused("club_search", query);
      fixture(
        `
uid=expect(200,"account",session=sys.stdin.read())[1]["accountId"]
sql("UPDATE access_purchase_rights SET expires_at=now()+interval '1 day' WHERE kind='club' AND account_id=:'u'",u=uid)
`,
        member,
      );
      await refused("club_search", query);
    }
    const revoke = () =>
      execFileSync(process.execPath, [file, "revoke", web], {
        env: { HOME: home },
      });
    revoke();
    if (width === 1280) {
      await page.reload();
      await pair();
      await ok("club_search", query);
      revoke();
      await refused("club_search", query);
    }
    assert.deepEqual(readdirSync(join(home, ".club-library-mcp")), []);
    await page.reload();
    await page
      .getByText("Нет активных подключений.", { exact: true })
      .waitFor();
    await page.getByRole("link", { name: /← Библиотека клуба/ }).click();
    await page.waitForURL(web + "/club-library");
    assert.deepEqual(errors, []);
  });

for (const width of [390, 1280])
  test("club library role navigation at " + width, async (t) => {
    const web = fixture("print(web)").trim();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(5000);
    await page.route("https://**/*", (route) => route.abort());
    const errors = [];
    function check(message) {
      if (
        /InvalidStateError|Transition was aborted|ViewTransition opt-in disabled/i.test(
          message,
        )
      )
        errors.push(message);
    }
    page.on("pageerror", (error) => check(error.toString()));
    page.on("console", (msg) => check(msg.text()));
    async function role(name) {
      const selector = '[data-local-role="' + name + '"]:visible';
      if (!(await page.locator(selector).count()))
        await page.locator(".local-more:visible").first().click();
      await Promise.all([
        page.waitForEvent("domcontentloaded"),
        page.locator(selector).first().click(),
      ]);
    }
    await page.goto(web + "/club-library");
    await role("buyer");
    await page.goto(web + "/courses/resources");
    const set = page.locator('.rs-card a[href^="/club-library/set/"]').first();
    if (await set.count()) {
      await set.click();
      await page.locator("#cl-choice").waitFor();
    }
    await role("guest");
    await role("buyer");
    await page.goto(web + "/courses/resources");
    await role("author");
    await page.waitForLoadState("networkidle");
    assert.deepEqual(errors, []);
  });
