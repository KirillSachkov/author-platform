import test from "node:test";
import assert from "node:assert/strict";
import { authorCall } from "../packages/contracts/author-api.js";

await test("club resources accept a link without advice and reject unsafe or ambiguous destinations", () => {
  const save = (url: string) =>
    authorCall.safeParse({
      tool: "club",
      command: {
        action: "saveResource",
        draft: {
          title: "Студия",
          url,
          description: "Собрать макет",
          type: "Приложение",
          topics: ["Дизайн"],
        },
      },
    }).success;
  assert.equal(save("https://example.test/editor"), true);
  for (const url of [
    "javascript:alert(1)",
    "https://user@example.test/",
    "//example.test/",
    "https://example.test/\nnext",
  ])
    assert.equal(save(url), false);
});
import { requiredPermissions } from "../packages/contracts/author-permissions.js";
await test("only publication grants allow making resources visible or hiding them", () => {
  for (const action of ["publishResource", "hideResource"]) {
    const call = authorCall.parse({
      tool: "club",
      command: {
        action,
        id: "00000000-0000-4000-8000-000000000001",
        version: 2,
      },
    });
    assert.deepEqual(requiredPermissions(call), ["publish"]);
  }
});
import { agentText } from "../packages/contracts/resources.js";
import { learningDestination } from "../apps/web/entry-route.js";
await test("resource guidance respects known goals and separates permissions", () => {
  const text = agentText({
    title: "Свет",
    url: "https://example.test/lamp",
    description: "Настроить свет",
    topics: ["Дизайн"],
    type: "CLI",
    instruction: "Покажи запуск.",
  });
  for (const part of [
    "цель",
    "Покажи запуск.",
    "разрешение на чтение проекта",
    "отдельное разрешение на получение файлов",
  ])
    assert.ok(text.includes(part), part);
  assert.doesNotMatch(
    text,
    /помоги установить|Проверь запуск|Проверь, что уже установлено/,
  );
});
await test("sign-in returns to the resource directory", () => {
  assert.equal(learningDestination("/courses/resources"), "/courses/resources");
});
await test("sign-in returns to the group that a letter leads to", () => {
  const group = "/communities/abc123de-3456-4567-89ab-cdef12345678";
  assert.equal(learningDestination(group), group);
  for (const other of ["/communities", group + "/more", "/" + group])
    assert.equal(learningDestination(other), undefined);
});

await test("templates copy the complete example verbatim, without a URL or setup", () => {
  const example =
    "  Пример ".repeat(700) + "Собери план.\n\n1. Цель\n2. Срок <дата>\n";
  const save = (type: string, example?: string) =>
    authorCall.safeParse({
      tool: "club",
      command: {
        action: "saveResource",
        draft: {
          title: "План",
          description: "План работы",
          topics: ["Обучение"],
          type,
          example,
        },
      },
    });
  const result = save("Шаблон", example);
  assert.ok(result.success);
  const { data } = result;
  assert.ok(data.tool === "club" && data.command.action === "saveResource");
  assert.ok(agentText(data.command.draft).includes(example));
  assert.equal(save("Шаблон", "  ").success, false);
  assert.equal(save("CLI", example).success, false);
});
await test("placement belongs to a material draft, public exposure to publication", () => {
  const materialId = "00000000-0000-4000-8000-000000000001";
  const resourceId = "00000000-0000-4000-8000-000000000002";
  const afterVideoId = "00000000-0000-4000-8000-000000000003";
  const append = {
    tool: "material_draft",
    command: {
      action: "append",
      materialId,
      afterVideoId,
      body: { kind: "resource", text: "Для второго шага", resourceId },
    },
  };
  assert.deepEqual(requiredPermissions(authorCall.parse(append)), ["draft"]);
  assert.deepEqual(
    requiredPermissions(
      authorCall.parse({
        tool: "material_draft",
        command: {
          action: "removeResource",
          materialId,
          blockId: afterVideoId,
          version: 1,
        },
      }),
    ),
    ["draft"],
  );
  assert.deepEqual(
    requiredPermissions(
      authorCall.parse({
        tool: "programme",
        command: {
          action: "publishLessons",
          lessons: [{ materialId, version: 1, showResourcesToGuests: true }],
        },
      }),
    ),
    ["publish"],
  );
  assert.equal(
    authorCall.safeParse({
      ...append,
      command: {
        ...append.command,
        body: { ...append.command.body, instruction: "подмена" },
      },
    }).success,
    false,
  );
});

import { lessonContent } from "../apps/web/materials-page.js";
import type { Draft } from "../packages/contracts/materials.js";
await test("only visible placements contribute to the combined instructions, in lesson order", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const lesson: Draft = {
    id,
    title: "Практика",
    blocks: [
      "Первый шаг https://example.test/?token=private",
      "Скрытый шаг",
      "Второй шаг https://example.test/#session=private https://example.test/#password=private https://example.test/#/go?%73ig=private https://example.test/#steps https://example.test/#/authors?page=2",
    ].map((text, i) => ({
      id: id.slice(0, -1) + String(i + 2),
      version: 1,
      alternatives: [],
      body: { kind: "resource", resourceId: i === 1 ? "hidden" : id, text },
    })),
  };
  const html = lessonContent(
    lesson,
    "/api/v1/lessons",
    undefined,
    {},
    "reader",
    [
      {
        id,
        title: "Образец",
        type: "Шаблон",
        example: "Пример <разметки>",
        description: "Описание",
        topics: ["Обучение"],
      },
    ],
  );
  assert.doesNotMatch(html, /Скрытый шаг|undefined|data-rs="save"/);
  assert.match(html, /Всё для агента/);
  const bundle = html.split("data-resource-bundle")[1]!;
  assert.doesNotMatch(bundle, /private/);
  assert.match(bundle, /#steps/);
  assert.ok(bundle.includes("https://example.test/#/authors?page=2"));
  assert.match(
    html,
    /data-resource-bundle[^>]*>[^<]*Первый шаг[^<]*Пример &lt;разметки&gt;[^<]*Второй шаг[^<]*Пример &lt;разметки&gt;/,
  );
});
await test("legacy linked templates retain their instruction and advice when renamed", () => {
  const draft = {
    title: "План",
    description: "Собрать план",
    url: "https://example.test/plan",
    type: "Шаблон" as const,
    topics: ["Дизайн" as const],
  };
  const current = { id: "00000000-0000-4000-8000-000000000001", version: 1 };
  assert.ok(
    authorCall.safeParse({
      tool: "club",
      command: { action: "saveResource", current, draft },
    }).success,
  );
  const text = agentText({ ...draft, instruction: "Шаг", tip: "Совет" });
  for (const part of [draft.url, "Шаг", "Совет"])
    assert.ok(text.includes(part));
});

await test("the author can add the same safe overview to a resource without relaxing template requirements", () => {
  const overview = {
    summary: "Пример",
    diagram: { kind: "hub", nodes: ["Раз", "Два", "Три"], caption: "Состав" },
    repository: "https://github.com/example/demo",
  };
  const draft = {
    title: "План",
    description: "Пример",
    type: "Шаблон",
    topics: ["Обучение"],
    example: "Пример",
    overview,
  };
  const save = (patch: object) =>
    authorCall.safeParse({
      tool: "club",
      command: { action: "saveResource", draft: { ...draft, ...patch } },
    });
  assert.ok(save({}).success);
  assert.ok(
    !save({ overview: { ...overview, website: "https://localhost" } }).success,
  );
  assert.ok(!save({ example: undefined }).success);
});

import { withoutPersonalLinks } from "../apps/web/delivery-text.js";
import { actions } from "../apps/web/resource-overview.js";
import { resourceOverview } from "../packages/contracts/resource-overview.js";

await test("personal sale routes never reach public overview links, agent prompts or direct link copy", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const path = "/offers/" + id;
  const url = "https://example.org" + path;
  const overview = {
    summary: "План",
    diagram: { kind: "flow", nodes: ["А", "Б", "В"], caption: "Шаги" },
  };
  for (const value of [
    url,
    url + "/",
    "https://example.org//offers/" + id,
    path,
  ])
    for (const key of ["website", "repository"])
      assert.ok(
        !resourceOverview.safeParse({ ...overview, [key]: value }).success,
      );
  const publicUrl = "https://example.org/offers/guide";
  assert.ok(
    resourceOverview.safeParse({ ...overview, website: publicUrl }).success,
  );
  for (const link of [
    url,
    path,
    "." + path,
    ".." + path,
    "//example.org" + path,
    path.slice(1),
    "/%6fffers/" + id,
    path + "?restore=private",
    url + "#next",
  ]) {
    const text = withoutPersonalLinks("Шаг [" + publicUrl + "](" + link + ").");
    assert.ok(!text.includes(id));
    assert.ok(text.includes(publicUrl));
  }
  const draft = {
    title: "План",
    type: "Шаблон" as const,
    topics: ["Дизайн" as const],
    description: path,
    url,
    example: "Шаг " + url,
    instruction: path,
    tip: url,
  };
  assert.doesNotMatch(agentText(draft, path), /00000001/);
  assert.doesNotMatch(actions(undefined, draft), /data-link|00000001/);
  assert.match(actions(undefined, { ...draft, url: publicUrl }), /data-link/);
});

await test("parentheses and apostrophes inside URLs do not expose credentials in ordinary resources", () => {
  const clean = "date +%Y/%m/%d ./docs/O'Reilly(v1) /tmp/100% /usr/bin/env";
  const guide = "https://example.org/doc(v1)";
  for (const url of [
    guide + "?token=private",
    "https://example.org/O'Reilly?token=private",
    "/O'Reilly(v2)#session=private",
    "https://example.org/a(b(c))?%74oken=private",
  ]) {
    const draft = {
      title: "Текст",
      type: "Сайт" as const,
      topics: ["Дизайн" as const],
      description: clean,
      url,
      instruction: url,
    };
    if (url.startsWith("https:"))
      assert.ok(!actions(undefined, draft).includes("data-link"));
    assert.ok(!agentText(draft, url).includes("private"));
    assert.equal(withoutPersonalLinks(`[${guide}](${url}).`), `[${guide}]().`);
    assert.equal(withoutPersonalLinks(`'${url}'`), "''");
    assert.equal(withoutPersonalLinks(`\`${url}\``), "\`\`");
  }
  assert.equal(withoutPersonalLinks(clean), clean);
});

await test("templates preserve local imports and commands without retaining private destinations", () => {
  const code = [
    "import auth from './auth/config.js';",
    'export { view } from "../../account/views/index.ts";',
    "const orders = require('../orders/client');",
    "import('./checkout/form.js')",
    "cp ./auth/config.ts ../dist/auth/config.ts",
    "cat ../../auth/keys.json | tee ./account/log.txt",
    "cp src/auth/config.ts dist/auth/config.ts",
    "cd ../auth/ && ls ./",
    "cp auth/config.ts ../auth/config.ts",
    "node ./auth/build",
    "import '../auth/register';",
    "const x = require('./auth/config.js'); // ./docs/auth/config.js",
    "ls ./auth/ ../orders/",
    "// Путь /usr/local/bin/ и дата +%Y/%m/%d",
    "git add auth/config.ts && npx tsx ./auth/build.ts",
    "jest.mock('./auth/config.js'); fetch('./auth/private.json')",
    "Измени `auth/config.ts` и orders/api.ts, затем checkout/[id].ts.",
    "├── orders/api.ts",
    'import { auth } from "@/auth"; import cfg from "@/auth/config";',
    "cp ~/auth/x ${DIR}/auth/y && cp $DIR/orders/a.ts папка/auth/b.ts",
    "Есть ли у тебя auth/config.ts? Смотри auth/config.ts:20 и ./orders/a.ts:3:14.",
    "Строка auth/config.ts#L20-L30, том ./auth/data:/app/auth",
    "[Файлы]:\n- auth/config.ts",
    "if (trial?.key !== key) reset(); const id = data?.session;",
    "return user?.token ?? x?.[key] ?? x?.auth(); if (a?.key==='x') b();",
    'saved?key:null; a ?token : b; fn(a?:Token); open("?delivery=" + id);',
    "chmod +x ./orders/run.sh && cp $SRC auth/*.ts && ls auth/",
    "[Справка](../docs/auth/config.md) https://example.org/docs/auth/?author=Ivan",
  ].join("\n");
  assert.equal(withoutPersonalLinks(code), code);
  const draft = {
    title: "Импорт",
    type: "Шаблон" as const,
    topics: ["Дизайн" as const],
    description: "Проверка примера",
    example: code,
  };
  assert.ok(agentText(draft).includes(code));
  for (const link of [
    "/auth/session",
    "../account/private",
    "./orders/123",
    "../../checkout/123",
    "../account/private.html",
    "./auth/private.json",
    "../%61uth/private",
    "https://example.org/auth/config.js",
    "//example.org/orders/1",
    "./offers/00000000-0000-4000-8000-000000000001",
    "../docs/a.js?token=private",
    "src/auth/config.ts#session=private",
    "./auth/config.js?delivery=private",
    "?%74oken=private",
  ]) {
    assert.equal(withoutPersonalLinks(`[Ссылка](${link}).`), "[Ссылка]().");
    assert.equal(withoutPersonalLinks(`[Ссылка](<${link}>)`), "[Ссылка](<>)");
    assert.equal(withoutPersonalLinks(`[вход]: ${link}\n`), "[вход]: \n");
    assert.equal(
      withoutPersonalLinks(`<a href="${link}">Вход</a>`),
      '<a href="">Вход</a>',
    );
    assert.equal(withoutPersonalLinks(`> - [вход]: ${link}`), "> - [вход]: ");
    assert.equal(
      withoutPersonalLinks(`<button formaction=" ${link}">`),
      '<button formaction=" ">',
    );
    // Outside a link a plain relative path names a file and carries no access.
    const plain = /^\.{1,2}\/(?!offers\/)[\w./-]+$/.test(link);
    assert.equal(
      withoutPersonalLinks(`\n${link}\n`),
      plain ? `\n${link}\n` : "\n\n",
    );
  }
  for (const link of [
    "@/auth/x?token=private",
    "~/x#session=private",
    "?token=private",
    "https://example.org/a?x=1&%74oken=private",
    "#/view?signature=private",
    "https://:0/auth/private",
    "https://user:private@",
    "?token=$1private",
    "auth/x:https://example.org/auth/session",
    "@/offers/00000000-0000-4000-8000-000000000001",
  ])
    assert.doesNotMatch(
      withoutPersonalLinks(link),
      /private|session|00000000/,
      link,
    );
  assert.equal(withoutPersonalLinks("Открой /auth/session?"), "Открой ?");
  assert.equal(withoutPersonalLinks("**/auth/session**"), "**");
  assert.equal(withoutPersonalLinks("[Вход](./auth/config.js)"), "[Вход]()");
  assert.equal(
    withoutPersonalLinks("import './auth/x.js?token=private';"),
    "import '';",
  );
});

await test("public searches and local commands survive while relative delivery links stay private", () => {
  const command = "cp src/auth/config.ts dist/auth/config.ts";
  const id = "00000000-0000-4000-8000-000000000001";
  for (const suffix of [
    "?keyword=club",
    "?author=Ivan",
    "#/search?author=Ivan&keyword=club",
  ]) {
    const url = "https://example.org/search" + suffix;
    const draft = {
      title: "Поиск",
      type: "Шаблон" as const,
      topics: ["Дизайн" as const],
      url,
      description: "Материалы",
      example: command + " " + url,
      instruction: "[Получить](?delivery=" + id + ")",
    };
    const text = agentText(draft);
    assert.ok(text.includes(command + " " + url));
    assert.ok(!text.includes(id));
    assert.match(actions(undefined, draft), /data-link/);
  }
  for (const prefix of [
    "?delivery=",
    "?%64elivery=",
    "#delivery=",
    "./?delivery=",
    "?author=Ivan&apiKey=",
    "?keyword=club&authToken=",
    "?keyword=club&author_token=",
    "?sessionId=",
    "?signature=",
    "src/auth/config.ts?access_token=",
  ]) {
    assert.ok(
      !withoutPersonalLinks("[Получить](" + prefix + id + ")").includes(id),
      prefix,
    );
  }
});
