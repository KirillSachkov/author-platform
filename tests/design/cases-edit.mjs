// The author's mode beside its boards. The boards are static, so the reference
// keeps only what the product does (removals are the agreed functional
// differences) and receives the same synthetic text.
import { randomUUID } from "node:crypto";

// Author drafts the learner's catalogue does not need.
export async function prepareAuthor({ call, sql, project, ids }) {
  const command = (action, fields = {}) =>
    call("courses", { action, ...fields });
  const out = {};
  const draft = (
    await call("materials", { action: "create", title: "Первый дубль" })
  ).draft.id;
  out.lesson = draft;
  await call("materials", {
    action: "append",
    materialId: draft,
    body: { kind: "video", text: "Первый дубль" },
  });
  await sql(`INSERT INTO materials_video_uploads(id,material,block,project,filename,bytes,fingerprint,state,external,embed,init_sent,duration_seconds)
    SELECT gen_random_uuid(),id,(b->>'id')::uuid,'${project}','video.mp4',1,repeat('a',64),'ready',gen_random_uuid(),'https://kinescope.io/embed/'||gen_random_uuid(),true,750
    FROM materials_drafts, jsonb_array_elements(blocks) b WHERE id='${draft}' AND b->'body'->>'kind'='video'`);
  const text = (style, value) =>
    call("materials", {
      action: "append",
      materialId: draft,
      body: { kind: "text", style, text: value },
    });
  await text(
    "paragraph",
    "Первый дубль не обязан быть хорошим — он нужен, чтобы услышать себя со стороны. Запиши пять минут без остановки, послушай через день и отметь три места, где хочется перебить самого себя.",
  );
  await text("quote", "Не правь запись в тот же день.");
  const { assetId } = await call("materials", {
    action: "upload",
    materialId: draft,
    mime: "application/octet-stream",
    data: "YWJj",
  });
  await call("materials", {
    action: "append",
    materialId: draft,
    body: { kind: "file", text: "Список проверки звука.pdf", assetId },
  });
  const { id, version } = await command("create", { title: "Первый выпуск" });
  out.course = id;
  const place = (title) => ({
    id: randomUUID(),
    materialId: title === "Первый дубль" ? draft : ids[title],
  });
  const entries = [
    ["Подготовка", ["Идея и формат", "Кто твой слушатель", "План выпуска"]],
    ["Запись", ["Сценарий без бумажки", "Первый дубль", "Звук за 10 минут"]],
    ["Монтаж", ["Монтаж за час", "Музыка и паузы"]],
  ].map(([title, lessons]) => ({
    id: randomUUID(),
    title,
    lessons: lessons.map(place),
  }));
  const saved = await command("save", { courseId: id, version, entries });
  const covered = await command("cover", {
    courseId: id,
    version: saved.version,
    cover: "first",
  });
  await command("publishProgramme", { courseId: id, version: covered.version });
  const guide = await call("courses/club/guides", {
    action: "create",
    kind: "collection",
    title: "Микрофоны: что выбрать",
  });
  out.collection = guide.id;
  await call("courses/club/guides", {
    action: "save",
    id: guide.id,
    version: guide.version,
    draft: {
      title: "Микрофоны: что выбрать",
      sections: [
        {
          title: "Микрофоны: что выбрать",
          steps: [
            [
              "guide",
              "Начни отсюда: три типа микрофонов и когда покупка не нужна",
            ],
            [
              "Микрофон: выбор и постановка",
              "Как поставить микрофон — урок из курса",
            ],
            ["noise", "Если шумит — сначала это, а не новый микрофон"],
          ].map(([key, note]) => ({ kind: "material", id: ids[key], note })),
        },
      ],
    },
  });
  const past = randomUUID();
  const live = (fields) =>
    command("live", { command: { id: past, ...fields } });
  await live({
    action: "schedule",
    audience: { club: true },
    title: "Вопросы о монтаже",
    at: new Date(Date.now() + 3600000).toISOString(),
    link: "https://meet.example.test/room",
  });
  await live({ action: "start", version: 1, notify: false });
  await sql(
    `UPDATE funnels.live_session SET scheduled_at='2026-11-27T19:00:00+03' WHERE id='${past}'`,
  );
  const workspace = await call("courses/club/guides", { action: "list" });
  const nav = workspace.guides.find((g) => g.kind === "navigation" && !g.scope);
  out.navigation = nav.id;
  const [how, path, best] = nav.draft.sections;
  await call("courses/club/guides", {
    action: "save",
    id: nav.id,
    version: nav.version,
    draft: {
      title: nav.draft.title,
      sections: [
        how,
        { ...path, steps: path.steps.slice(0, 3) },
        {
          ...best,
          steps: best.steps.filter((s) => s.id !== ids.collections[0]),
        },
      ],
    },
  });
  // The board shows three cards.
  await sql(
    `UPDATE funnels.announcement SET published=false WHERE id NOT IN (SELECT DISTINCT ON (command->>'title') id FROM funnels.announcement WHERE command->>'title' IN ('Как выбрать микрофон','Разбор выпусков участников','Свет и кадр') ORDER BY command->>'title', created_at DESC)`,
  );
  return out;
}

function frame({ width, data }) {
  const root = document.getElementById("root");
  if (!window.boardHtml) window.boardHtml = root.innerHTML;
  root.innerHTML = window.boardHtml;
  const dev = root.querySelector(
    width < 700 ? ".dev.p" : width < 1200 ? ".dev.t" : ".dev.d",
  );
  root.replaceChildren(dev);
  Object.assign(document.body.style, { background: "none", margin: "0" });
  dev.style.cssText = "padding:0;border-radius:0";
  dev.querySelector(".isl")?.remove();
  dev.querySelector(".scr").style.cssText =
    "width:100vw;min-height:100vh;border-radius:0";
  dev.querySelector(".vp").style.paddingTop = "0";
  // A served page always has the sidebar and the rail in view.
  const $ = (s) => [...dev.querySelectorAll(s)];
  const text = (from, to) => {
    const walk = document.createTreeWalker(dev, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());)
      if (n.nodeValue.includes(from))
        n.nodeValue = n.nodeValue.replace(from, to);
  };
  const field = (label) =>
    $(".field").filter((f) => f.querySelector(".flab")?.textContent === label);
  const row = (title) =>
    $(".row").filter((f) => f.querySelector(".rtt")?.textContent === title);
  const drop = (list) => list.forEach((n) => n.remove());
  text("Константин", "Автор");
  for (const n of $(".sava")) n.textContent = "А";
  new Function("$", "text", "field", "row", "drop", "width", data.patch ?? "")(
    $,
    text,
    field,
    row,
    drop,
    width,
  );
  return { height: Math.ceil(dev.querySelector(".vp").scrollHeight) };
}
const widths = [390, 768, 1280];
// The state of a recording comes from the provider; here it is ready, as drawn.
async function readyVideo(app) {
  await app.route("**/api/v1/materials", (route) =>
    route.request().postDataJSON()?.action === "video_status"
      ? route.fulfill({
          json: {
            attempt: {
              id: "00000000-0000-4000-8000-000000000001",
              label: "ap-upload-00000000-0000-4000-8000-000000000001",
              bytes: 1,
              state: "ready",
              externalId: null,
              transferIssue: null,
              endpoint: null,
              embed: null,
              filename: "video.mp4",
            },
          },
        })
      : route.fallback(),
  );
  await app.reload();
  await app.evaluate(() => document.fonts.ready);
}
async function fillLive(app) {
  for (const [name, value] of [
    ["title", "Звук: ответы на вопросы"],
    ["day", "2026-12-11"],
    ["time", "19:00"],
    ["link", "https://t.me/club"],
  ])
    await app.locator(`[data-live="schedule"] [name="${name}"]`).fill(value);
  await app.evaluate(() => document.activeElement.blur());
}
const dropButtons = `const names = (list) => drop($(".btn").filter((b) => list.includes(b.textContent.trim())));`;
export function cases(f) {
  const { ids } = f;
  const e = ids.edit;
  const item = (name, board, route, patch, more = {}) => ({
    name,
    board,
    route,
    role: "author",
    prepare: frame,
    widths,
    themes: ["light"],
    data: { patch },
    ...more,
  });
  return [
    item(
      "author-course",
      "AuthorCourse",
      `/courses/${e.course}`,
      dropButtons +
        `
      text("3 изменения", "1 изменение"); names(["Подобрать цвет"]);
      drop($(".badge.line")); drop(field("Доступ")); drop(field("Цена")); drop(row("Группа курса"));
      text("4 раздела", "Нет"); text("Изменить", "Создать"); text("1 запланирован", "0 запланировано");`,
    ),
    item(
      "author-lesson",
      "AuthorLesson",
      `/courses/${e.course}/lessons/${e.lesson}?edit=1`,
      `
      text("12:30", ""); drop($(".vp .mono").filter((n) => !n.textContent.trim())); text("Важно.", ""); text(" Не правь", "Не правь");
      text("PDF · 240 КБ", "PDF");
      drop(field("Тема")); drop(row("Показать в Знаниях")); drop(row("Кнопка «Обсудить»"));`,
      { act: readyVideo, wait: 300 },
    ),
    item(
      "author-material",
      "AuthorMaterial",
      `/author/materials/${ids.noise}`,
      `
      text("Новый материал", "Материал"); $(".cbar .mono").forEach((n) => { n.textContent = "опубликовано"; });
      drop(field("Обложка")); drop(row("Показать в «Новом»"));
      const names = ["Звук", "Подготовка", "Монтаж"]; $(".chips").forEach((list) => [...list.children].forEach((c, i) => { if (names[i]) c.textContent = names[i]; else c.remove(); }));`,
    ),
    item(
      "author-collection",
      "AuthorCollection",
      `/club?edit=${e.collection}`,
      `
      text("Материалы · 5", "Материалы · 3"); drop($(".hide-d")); drop($(".aside"));`,
    ),
    item(
      "author-navigation",
      "AuthorNavigation",
      `/club?edit=${e.navigation}`,
      `
      const heads = $(".sh"); heads[0].nextElementSibling.remove(); heads[0].remove();
      text("Материал · 3 мин", "Материал · 1 мин"); text("Разбор первых выпусков", "Разбор первых выпусков участников"); text("Запись эфира", "Материал");
      drop($(".segb").slice(2)); drop($(".chip").filter((c) => ["Эфиры", "Тема"].includes(c.textContent)));`,
    ),
    item(
      "author-lives",
      "AuthorLives",
      "/courses/live",
      `
      text(" · 6 вопросов", ""); text("Трансляция в клубном чате", "https://t.me/club"); drop(row("Напомнить участникам")); drop(row("Вопросы заранее")); drop(row("Опубликовать в Знаниях")); drop($(".chips"));
      text("Файл или ссылка", "Выбери опубликованный материал");
      const planned = $(".rows")[0]; const line = (d, m, t, s) => { const n = planned.children[0].cloneNode(true); n.querySelector("b").textContent = d; n.querySelector(".mono").textContent = m; n.querySelector(".rtt").textContent = t; n.querySelector(".rts").textContent = s; return n; };
      planned.append(line("11", "дек", "Звук: ответы на вопросы", "Клуб · 19:00"));
      const card = $(".card").find((n) => n.style.borderColor); const head = $(".sh")[1].cloneNode(true); head.firstChild.textContent = "Записи";
      const rows = planned.cloneNode(false); rows.append(line("20", "ноя", "Разбор первых выпусков", "Клуб · 19:00 · запись"), line("27", "ноя", "Вопросы о монтаже", "Клуб · 19:00 · запись")); card.after(head, rows); drop($(".segb").slice(2));`,
      { act: fillLive },
    ),
    item(
      "author-announcements",
      "AuthorAnnouncements",
      "/courses/announcements/new?title=" +
        encodeURIComponent("Как выбрать микрофон") +
        "&link=/club/collections/" +
        ids.collections[0],
      `
      drop($(".g3 .ib")); text("Эфир · 4 декабря", "Эфир"); for (const t of ["до 7 декабря", "до 4 декабря", "до 10 декабря"]) text(t, "");
      drop($(".g3 span").filter((n) => n.style.opacity === "0.7"));
      drop(field("До")); for (const n of field("Подпись")) { n.children[0].textContent = "Текст"; n.children[1].textContent = "Собрал всё о микрофонах."; } drop($(".segb").slice(2)); drop($(".aside div").filter((n) => n.style.gridTemplateColumns.includes("64px"))); text("Закрепить", "Опубликовать на главной");`,
      {
        act: (app) =>
          app
            .locator('[name="text"]')
            .fill("Собрал всё о микрофонах.")
            .then(() => app.evaluate(() => document.activeElement.blur())),
      },
    ),
  ];
}
