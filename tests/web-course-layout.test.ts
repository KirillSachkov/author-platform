import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReaderGuide } from "../packages/contracts/club-guides.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../packages/contracts/learning.js";
import { people } from "../apps/web/home-blocks.js";
import type { HomeData } from "../apps/web/home-data.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

const id = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const course = id(1);
const lesson = (n: number) => ({ id: id(100 + n), materialId: id(200 + n) });
const titles = [
  "Вводный урок",
  "Тема выпуска",
  "Портрет слушателя",
  "Первый дубль",
  "Чистый звук",
  "План на месяц",
];
const chapters: LearnerProgramme["entries"] = [
  lesson(1),
  { id: id(11), title: "Замысел", lessons: [lesson(2), lesson(3)] },
  { id: id(12), title: "Запись", lessons: [lesson(4), lesson(5)] },
  lesson(6),
];
const route = (n: number) =>
  `/courses/${course}/lessons/${id(200 + n)}` as const;
async function pages(
  t: { after(close: () => Promise<void>): void },
  options: {
    entries?: LearnerProgramme["entries"];
    withCover?: boolean;
    guest?: boolean;
    recorded?: boolean;
    at?: string;
    parts?: number[];
    news?: boolean;
    newsLink?: string;
    clubLive?: boolean;
    sections?: ReaderGuide["sections"];
    cards?: KnowledgeCard[];
  } = {},
) {
  const entries = options.entries ?? chapters;
  const materials = titles.map((title, i) => ({
    id: id(201 + i),
    title,
    open: true,
    completed: i === 1,
  }));
  const programme = {
    id: course,
    title: "Подкаст с нуля",
    entries,
    materials,
    full: !options.guest,
    ...(options.guest
      ? {}
      : {
          progress: {
            done: 1,
            total: 6,
            completedAt: null,
            visitedAt: null,
            newLessons: [],
            missing: null,
            resume: { ...materials[3], route: route(4) },
          },
        }),
  };
  const web = await startWebFixture((req, res) => {
    const path = new URL(req.url ?? "", "http://api").pathname;
    const n = Number(path.slice(-3)) - 200;
    if (path === "/api/v1/courses/cabinet")
      return options.guest
        ? json(res, 401, { error: "unauthenticated" })
        : json(res, 200, {
            email: "learner@example.test",
            author: false,
            club: { expires: null, previous: null },
            mine: 0,
            lives: true,
            navigator: true,
            courses: [
              {
                id: course,
                title: "Подкаст с нуля",
                cover: "first",
                modules: 2,
                lessons: 6,
                club: false,
                updated: false,
                progress: programme.progress,
                stopped: null,
              },
            ],
          });
    if (path === "/api/v1/courses/club/guides")
      return json(res, 200, {
        guides: [
          {
            id: id(32),
            kind: "collection",
            title: "Звук в комнате",
            cover: "tools",
            sections: options.sections ?? [
              {
                title: "Звук",
                steps: [
                  {
                    kind: "material",
                    id: id(201),
                    title: titles[0],
                    route: route(1),
                  },
                ],
              },
            ],
          },
          {
            id: id(33),
            kind: "navigation",
            title: "С чего начать",
            sections: [],
          },
        ],
      });
    if (path === "/api/v1/courses") return json(res, 200, {});
    if (path === "/api/v1/courses/library")
      return json(res, 200, { courses: [], materials: [], purchases: null });
    if (path === "/api/v1/courses/knowledge")
      return json(res, 200, {
        cards: options.cards ?? [],
        topics: [],
        programmes: [],
      });
    if (options.news && path.startsWith("/api/v1/courses/announcements"))
      return json(res, 200, {
        items: [
          {
            id: id(8),
            title: "Новая встреча",
            text: "Приходите с вопросами",
            link: options.newsLink ?? null,
            pinned: true,
            publishedAt: "2026-01-01T10:00:00Z",
          },
        ],
      });
    if (
      path === "/api/v1/courses/live" ||
      path === "/api/v1/courses/live/" + id(7)
    )
      return json(res, 200, {
        items: [
          {
            id: id(7),
            courseId: options.clubLive ? null : course,
            title: "Разбор записи",
            at: options.at ?? "2030-01-01T10:00:00Z",
            link: "https://meet.example.test/session",
            version: 1,
            announced: true,
            started: false,
            materials:
              options.parts?.map((n) => id(200 + n)) ??
              (options.recorded ? [id(201)] : []),
            remind: false,
          },
        ],
      });
    if (
      path === "/api/v1/lessons/" + id(201) ||
      path.startsWith("/api/v1" + route(n).slice(0, -3))
    )
      return json(res, 200, {
        programme,
        material: {
          id: id(200 + n),
          title: titles[n - 1],
          blocks: options.withCover
            ? [true, false].map((cover, i) => ({
                id: id(700 + i),
                version: 1,
                alternatives: [],
                body: {
                  kind: "image",
                  text: cover ? "Служебная обложка" : "Схема урока",
                  assetId: id(800 + i),
                  ...(cover ? { cover: true } : {}),
                },
              }))
            : [],
        },
        author: false,
        completed: options.guest ? null : n === 2,
        saved: options.guest ? null : n === 4,
      });
    if (path === "/api/v1/courses/" + course)
      return json(res, 200, {
        ...programme,
        author: false,
        published: true,
      });
    return json(res, 404, { error: "not_found" });
  });
  t.after(web.close);
  return async function open(path: string, seen: string[] = []) {
    const cookies = [...(options.guest ? [] : ["learner=1"]), ...seen];
    const reply = await fetch(web.url + path, {
      headers: cookies.length ? { cookie: cookies.join("; ") } : {},
      redirect: "manual",
    });
    seen.push(...reply.headers.getSetCookie().map((c) => c.split(";")[0]!));
    const next = reply.headers.get("location");
    // The test does not leave the site.
    if (next && !next.startsWith("/")) return next;
    if (next) return open(next, seen);
    assert.equal(reply.status, 200, path);
    return reply.text();
  };
}
const part = (html: string, from: string, to: string) => {
  const start = html.indexOf(from);
  assert.ok(start >= 0, from);
  return html.slice(start, html.indexOf(to, start));
};
const panels = (html: string) => [
  part(html, 'aria-label="Действия с материалом"', "</nav>"),
  part(html, 'aria-label="Действия в конце материала"', "</nav>"),
];
// The way back stands first among the actions of a material.
const backTo = (html: string) =>
  /<a class="ab ico bk" data-back data-return href="([^"]+)" title="([^"]+)"/
    .exec(html)
    ?.slice(1);
const states = (panel: string) => ({
  saved: /data-bookmark="[^"]+" aria-pressed="(\w+)"/.exec(panel)?.[1],
  done: /data-completed="(\w+)"/.exec(panel)?.[1],
  shared: /data-share="([^"]+)"/.exec(panel)?.[1],
  next: /<a class="ab go"[^>]* href="([^"]+)"/.exec(panel)?.[1],
  order: [
    ...panel.matchAll(/data-(bookmark|completed|share|next|back)\b/g),
  ].map(([, name]) => name),
});

await test("catalogue and programme highlight the chosen section and knowledge keeps its schedule context", async (t) => {
  const open = await pages(t);
  const links = (html: string) =>
    part(html, '<nav class="side"', "</nav>").match(
      /<a\b[^>]*>[\s\S]*?<\/a>/g,
    ) ?? [];
  for (const [path, title] of [
    [`/courses/${course}?published=1&tab=materials`, "Материалы"],
    [`/courses/${course}?published=1&tab=lives`, "Эфиры"],
    ["/courses/library?filter=saved", "Закладки"],
  ] as const) {
    const current = links(await open(path)).find((item) =>
      item.includes('aria-current="page"'),
    );
    assert.ok(current && current.includes(title), path);
    assert.ok(current.includes("<svg"), title);
  }
  // Courses are filtered on their page, the sidebar has no copy of the filters.
  const started = await open("/courses?mine=1");
  assert.match(
    part(started, 'class="catalog-segments"', "</nav>"),
    /aria-current="true">В процессе/,
  );
  assert.ok(!links(started).some((item) => item.includes("mine=1")));
  const materials = await open(`/courses/${course}?published=1&tab=materials`);
  assert.match(materials, /aria-label="Поиск материалов"/);
  assert.doesNotMatch(materials, /class="scoperow"/);
  const inKnowledge = "?from=knowledge";
  for (const from of ["", inKnowledge]) {
    const schedule = await open("/courses/live" + from);
    const active = part(schedule, '<nav class="gnav"', "</nav>").match(
      /<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/,
    )?.[0];
    assert.ok(active?.includes("Знания"));
    const detailRoute = "/courses/live/" + id(7) + from;
    assert.ok(schedule.includes('href="' + detailRoute + '"'));
    const detail = await open(detailRoute);
    assert.equal(backTo(detail)?.[0], "/courses/live" + from);
  }
  const library = await open("/courses/library");
  assert.ok(
    links(library).some(
      (a) =>
        a.includes('href="/courses/live?from=knowledge"') &&
        a.includes("Эфиры"),
    ),
  );
});

await test("a session ahead keeps the course tab and a finished one opens its recording", async (t) => {
  const tab = `/courses/${course}?published=1&tab=lives`;
  const escaped = tab.replace("&", "&amp;");
  const detail = `/courses/live/${id(7)}?from=course`;
  const recording =
    "/lessons/" + id(201) + "?" + new URLSearchParams({ from: tab }).toString();
  for (const recorded of [false, true]) {
    const open = await pages(t, { recorded });
    const html = await open(tab);
    assert.ok(html.includes('href="' + (recorded ? recording : detail) + '"'));
    // The address of a finished session leads to the same material page.
    for (const route of recorded ? [detail, recording] : [detail]) {
      const page = await open(route);
      const sidebar = part(page, '<nav class="side"', "</nav>");
      assert.ok(
        sidebar.includes('href="' + escaped + '" aria-current='),
        route,
      );
      assert.match(
        part(page, '<nav class="nav"', "</nav>").match(
          /<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/,
        )?.[0] ?? "",
        /Курсы/,
      );
      assert.equal(backTo(page)?.[0], escaped);
      assert.equal(page.includes("Перейти на встречу"), !recorded);
      assert.equal(
        page.includes("После эфира здесь появится запись."),
        !recorded,
      );
      assert.doesNotMatch(page, /Напомнить|Вопрос</);
    }
  }
  const club = await pages(t, { clubLive: true });
  assert.ok(!(await club(detail)).includes('href="' + escaped + '"'));
});

await test("a session stays on the pages while it goes and leaves them later", async (t) => {
  const ago = (hours: number) =>
    new Date(Date.now() - hours * 3_600_000).toISOString();
  for (const [hours, shown] of [
    [1, true],
    [24, false],
  ] as const) {
    const open = await pages(t, { at: ago(hours) });
    for (const path of ["/", `/courses/${course}`]) {
      const page = await open(path);
      assert.equal(page.includes("уже начался"), shown, path);
      assert.equal(page.includes("/courses/live/" + id(7)), shown, path);
    }
  }
});

await test("a finished session with several materials is one recording on Home", async (t) => {
  const open = await pages(t, {
    parts: [1, 2],
    cards: [1, 2].map((n) => ({
      id: id(200 + n),
      title: titles[n - 1]!,
      route: `/lessons/${id(200 + n)}`,
      courses: [],
      course: null,
      received: [],
      open: false,
      club: true,
      live: true,
      fresh: false,
      saved: false,
      recent: null,
      repeat: null,
    })),
  });
  const page = await open("/");
  const tiles =
    part(page, 'class="hm-card hm-air"', "</section>").match(
      /class="hm-row"[^]*?<\/a>/g,
    ) ?? [];
  assert.equal(tiles.length, 1);
  assert.ok(tiles[0].includes(titles[0]!));
  // The picture repeats the title, so the keyboard meets the session once.
  assert.match(tiles[0], /class="hm-pic" aria-hidden="true"/);
});

await test("a pinned announcement opens the material itself and loses its mark on Home", async (t) => {
  const open = await pages(t, { news: true, newsLink: route(1) });
  const cookies: string[] = [];
  const row = async () =>
    part(await open("/", cookies), "Закреплённое", "</section>");
  const link = `/courses/announcements/${id(8)}?open=1`;
  assert.ok((await row()).includes(`href="${link}"`));
  assert.match(await row(), /Не просмотрено/);
  // The page of the announcement is passed by, the lesson opens.
  assert.match(await open(link, cookies), /Действия в конце материала/);
  assert.doesNotMatch(await row(), /Не просмотрено/);
  // An address in Russian fits the header of the reply.
  const outside = await pages(t, {
    news: true,
    newsLink: "https://example.test/урок",
  });
  assert.equal(
    await outside(link),
    "https://example.test/%D1%83%D1%80%D0%BE%D0%BA",
  );
  // Without a material the announcement has its own page.
  const text = await pages(t, { news: true });
  assert.ok(!(await text("/")).includes("?open=1"));
  assert.match(
    await text("/courses/announcements/" + id(8)),
    /Приходите с вопросами/,
  );
  // The way back leads where the reader came from.
  const list = await text("/courses/announcements");
  const fromList = `/courses/announcements/${id(8)}?from=list`;
  assert.ok(list.includes(`href="${fromList}"`));
  const back = async (path: string) =>
    part(await text(path), '<div class="cbar">', "</div>");
  assert.match(await back(fromList), /href="\/courses\/announcements"/);
  assert.match(await back("/courses/announcements/" + id(8)), /href="\/"/);
});

await test("Home names a chat once and says when its state is unknown", () => {
  const chat = (n: number, state: "member" | "unavailable", url?: string) => ({
    id: id(n),
    kind: "group" as const,
    title: `Чат ${n}`,
    state,
    ...(url ? { url } : {}),
  });
  const community = (...rows: ReturnType<typeof chat>[]) => ({
    introduction: null,
    linked: true,
    rows,
  });
  const cabinet = {
    accountId: "reader",
    author: true,
    courses: [],
    club: { expiresAt: null },
  };
  const data = {
    cabinet,
    programme: null,
    news: [],
    lives: [],
    cards: [],
    seen: false,
    openedNews: new Set<string>(),
    authorClub: community(chat(1, "member", "https://t.me/c/1/1")),
    community: community(
      chat(1, "member"),
      chat(2, "unavailable"),
      chat(3, "member", "https://t.me/c/1/1"),
    ),
  } as unknown as HomeData;
  const { chats } = people(data);
  assert.equal(chats.split("Чат 1").length, 2);
  assert.doesNotMatch(chats, /Чат 3/);
  assert.match(chats, /Чат 2<\/b><small>Пока не удалось проверить/);
});

await test("collection cards keep guide order, notes and only the permitted previews", async (t) => {
  const step = (n: number) => ({
    kind: "material" as const,
    id: id(200 + n),
    title: titles[n - 1]!,
    route: route(n),
  });
  const first: KnowledgeCard = {
    ...step(1),
    courses: [],
    course: null,
    received: [],
    open: false,
    club: true,
    live: false,
    fresh: false,
    saved: false,
    recent: null,
    repeat: null,
    fact: {
      kind: "text",
      excerpt: "Отрывок из урока",
      image: id(987),
      files: [],
      minutes: 3,
      publishedAt: null,
      seconds: null,
      position: 0,
      topic: null,
    },
  };
  const closed: KnowledgeCard = {
    ...first,
    ...step(2),
    route: null,
    fact: {
      ...first.fact!,
      image: id(765),
      excerpt: "Закрытый отрывок",
      files: ["закрытый.pdf"],
    },
  };
  const open = await pages(t, {
    sections: [
      {
        title: "Звук",
        steps: [step(3), { ...step(1), note: "Слушай <в наушниках>" }, step(2)],
      },
    ],
    cards: [closed, first],
  });
  const html = await open("/club/collections/" + id(32));
  const grid = part(html, 'class="page kp set-page"', "</ol>");
  assert.ok(grid.indexOf(titles[2]!) < grid.indexOf(titles[0]!));
  assert.ok(grid.indexOf(titles[0]!) < grid.indexOf(titles[1]!));
  assert.ok(grid.includes("Слушай &lt;в наушниках&gt;"));
  assert.match(grid, /<small>Текст · 3 мин<\/small>/);
  assert.ok(grid.includes("/lessons/" + id(203) + "?fromGuide=" + id(32)));
  assert.ok(grid.includes("/lessons/" + id(201) + "?fromGuide=" + id(32)));
  assert.ok(!grid.includes(id(202)) && !grid.includes(id(765)));
  assert.doesNotMatch(grid, /Закрытый отрывок|закрытый\.pdf/);
  const empty = await pages(t, { sections: [] });
  assert.match(
    await empty("/club/collections/" + id(32)),
    /В подборке пока нет материалов\./,
  );
});

await test("knowledge highlights the current guide and returns to the library", async (t) => {
  const open = await pages(t);
  const library = await open("/courses/library");
  assert.ok(library.includes('href="/club/navigation?from=knowledge"'));
  const navigator = await open("/club/navigation?from=knowledge");
  const collection = await open("/club/collections/" + id(32));
  const child = "/lessons/" + id(201) + "?fromGuide=" + id(32);
  assert.ok(collection.includes('href="' + child + '"'));
  for (const [html, label] of [
    [navigator, "Маршруты"],
    [collection, "Все материалы"],
    [await open(child), "Все материалы"],
    [await open("/courses/library?view=collections"), "Все материалы"],
  ] as const) {
    const header = part(html, '<nav class="gnav"', "</nav>");
    assert.ok(
      header
        .match(/<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/)?.[0]
        .includes("Знания"),
    );
    const panel = part(html, '<nav class="side"', "</nav>");
    const destinations = (markup: string) =>
      [...markup.matchAll(/href="([^"]+)"/g)].map((hit) => hit[1]);
    assert.deepEqual(
      destinations(panel),
      destinations(part(library, '<nav class="side"', "</nav>")),
    );
    assert.doesNotMatch(panel, /data-choice|[?&](topic|type)=/);
    assert.ok(
      panel
        .match(/<a\b[^>]*aria-current="page"[^>]*>[\s\S]*?<\/a>/)?.[0]
        .includes(label),
    );
  }
});
await test("both action panels of a lesson show the same state", async (t) => {
  const open = await pages(t);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const [top, end] = panels(await open(route(n))).map(states);
    const last = n === 6 ? "back" : "next";
    const next = n === 6 ? `/courses/${course}?published=1` : route(n + 1);
    assert.deepEqual(top, {
      saved: String(n === 4),
      done: String(n === 2),
      shared: "/lessons/" + id(200 + n),
      next,
      order: ["back", "bookmark", "completed", "share", last],
    });
    // The end of the text asks only for what is left to do.
    assert.deepEqual(end, {
      saved: undefined,
      done: top.done,
      shared: undefined,
      next,
      order: ["completed", last],
    });
  }
  for (const panel of panels(await open(route(6))))
    assert.match(panel, />Программа</);
  // The border of a chapter is named before the reader crosses it.
  for (const panel of panels(await open(route(3))))
    assert.match(panel, /aria-label="Дальше · глава «Запись»: Первый дубль"/);
});

await test("the programme of a lesson opens at its chapter beside the text and in the sheet", async (t) => {
  const open = await pages(t);
  const html = await open(route(4));
  const sheet = part(html, 'data-chapters="sheet"', "<!--/chapters-->");
  assert.match(sheet, /Глава 2 из 2/);
  const shown = [
    ...sheet.matchAll(/data-chapter="([^"]+)"( hidden)?/g),
  ].flatMap(([, chapter, hidden]) => (hidden ? [] : [chapter]));
  assert.deepEqual(shown, [id(12)]);
  assert.equal([...sheet.matchAll(/class="cpc[ "]/g)].length, 4);
  assert.equal([...sheet.matchAll(/aria-current="page"/g)].length, 1);
  assert.equal([...sheet.matchAll(/class="les[ "]/g)].length, 6);
  // One sidebar: the sections of the site on top, the course below them.
  const column = part(html, '<nav class="side"', "</nav>");
  const jump = part(column, '<div class="nc-jump"', "</div>");
  for (const label of ["Главная", "Курсы", "Знания", "Кабинет"])
    assert.ok(jump.includes(label), label);
  assert.ok(column.includes(`href="/courses/${course}?published=1"`));
  const tree = part(html, 'data-chapters="side"', "<!--/chapters-->");
  assert.match(tree, /Глава 2 из 2/);
  assert.equal([...tree.matchAll(/class="les[ "]/g)].length, 6);
  assert.equal(
    [...tree.matchAll(/class="les here"[^>]*aria-current="page"/g)].length,
    1,
  );
  assert.deepEqual(backTo(html), [
    `/courses/${course}?published=1`,
    "К программе",
  ]);
});

await test("the pages of a course keep its sidebar without repeating the chapters", async (t) => {
  const open = await pages(t);
  for (const path of [
    `/courses/${course}?published=1`,
    `/courses/${course}?published=1&tab=materials`,
  ]) {
    const column = part(await open(path), '<nav class="side"', "</nav>");
    for (const mark of ["nc-jump", "nc-course", "fmenu"])
      assert.ok(column.includes(mark), mark);
    assert.doesNotMatch(column, /nc-tree|\/lessons\//);
  }
});

await test("a lesson keeps the page it was opened from through its steps", async (t) => {
  const open = await pages(t);
  const library = "/courses/library?topic=%D0%97%D0%B2%D1%83%D0%BA&type=text";
  for (const [from, label] of [
    ["/", "К главной"],
    ["/courses", "К курсам"],
    [library, "К знаниям"],
    [library + "&state=pending", "К знаниям"],
    [
      `/courses/${course}?published=1&tab=materials&q=${encodeURIComponent("Длинный запрос ".repeat(7))}`,
      "К материалам курса",
    ],
    ["/courses/library?filter=mine", "К моим материалам"],
    ["/courses/library?filter=saved", "К сохранённому"],
    ["/club/collections/" + id(7), "К подборке"],
    ["/courses/live", "К эфирам"],
    ["/courses/live?from=knowledge", "К эфирам"],
    [`/courses/${course}?published=1&tab=materials`, "К материалам курса"],
  ] as const) {
    const query = "?" + new URLSearchParams({ from }).toString();
    const html = await open(route(3) + query);
    assert.deepEqual(backTo(html), [from.replaceAll("&", "&amp;"), label]);
    const link = (n: number) => (route(n) + query).replaceAll("&", "&amp;");
    for (const panel of panels(html))
      assert.ok(panel.includes(`href="${link(4)}"`), panel);
    assert.ok(html.includes(`class="les" href="${link(5)}"`));
  }
  for (const from of [
    "https://other.example.test/",
    "//other.example.test",
    "/\\other.example.test",
    "javascript:alert(1)",
    "/author",
    "/courses/library?next=1",
    "/courses/library?topic=a&topic=b",
    `/courses/${id(9)}?published=1`,
    `/courses/${course}?published=1`,
    "/#hash",
    "/" + "a".repeat(600),
  ]) {
    const html = await open(
      route(3) + "?" + new URLSearchParams({ from }).toString(),
    );
    assert.equal(backTo(html)?.[1], "К программе", from);
    assert.ok(html.includes(`href="${route(4)}"`), from);
  }
});

await test("a programme without chapters shows its lessons at once", async (t) => {
  const open = await pages(t, { entries: [1, 2, 3, 4, 5, 6].map(lesson) });
  const html = await open(route(3));
  assert.doesNotMatch(html, /data-choose-chapter|data-chapter-toggle/);
  assert.match(html, /урок 3 из 6/i);
  assert.equal(
    [
      ...part(html, 'data-chapters="sheet"', "<!--/chapters-->").matchAll(
        /class="les[ "]/g,
      ),
    ].length,
    6,
  );
});

await test("a guest reads an open lesson alone, without its course and the site", async (t) => {
  const open = await pages(t, { guest: true });
  const html = await open(route(2));
  assert.match(html, /<article class="lpad alone">/);
  assert.doesNotMatch(
    html,
    /<nav|<header class="ghead"|data-bookmark|data-completed|data-delivered|href="\/courses/,
  );
});

await test("guest club links preserve the destination after sign-in", async (t) => {
  const web = await startWebFixture((req, res) =>
    req.url === "/api/v1/commerce/offers?enrollment=1"
      ? json(res, 200, { offers: [] })
      : json(res, 401, {}),
  );
  t.after(web.close);
  for (const route of [
    "/club",
    "/club/navigation",
    "/club/collections/" + id(32),
  ]) {
    const reply = await fetch(web.url + route);
    assert.equal(reply.status, route === "/club" ? 200 : 401);
    const html = await reply.text();
    assert.ok(
      html.includes(
        'href="/account?returnTo=' + encodeURIComponent(route) + '"',
      ),
      route,
    );
  }
});

await test("a shared library lesson groups both course links inside its card", async (t) => {
  const courses = [
    { id: course, title: "Первый курс" },
    { id: id(2), title: "Второй курс" },
  ];
  const open = await pages(t, {
    cards: [
      {
        id: id(201),
        route: route(1),
        title: titles[0]!,
        courses,
        course: null,
        received: [],
        open: true,
        club: false,
        live: false,
        saved: false,
        fresh: false,
        recent: null,
        repeat: null,
      },
    ],
  });
  const card = part(
    await open("/courses/library"),
    '<details class="kc-courses">',
    "</details>",
  );
  assert.ok(card.includes("Выбрать курс"));
  for (const context of courses) {
    assert.equal(card.split(context.title).length, 2);
    assert.ok(
      card.includes(
        `<a href="/courses/${context.id}/lessons/${id(201)}?from=%2Fcourses%2Flibrary">${context.title}</a>`,
      ),
    );
  }
  // The material opened on its own folds the same courses into one line.
  const material = await open("/lessons/" + id(201));
  const list = part(material, '<details class="mc-many">', "</details>");
  assert.ok(list.includes("В 2 курсах"));
  assert.deepEqual(
    [...list.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href),
    courses.map((c) => `/courses/${c.id}/lessons/${id(201)}`),
  );
  const query = "?from=%2Fcourses%2Flibrary%3Ffilter%3Dsaved";
  const saved = await open("/lessons/" + id(201) + query);
  const links = part(saved, '<details class="mc-many">', "</details>");
  for (const context of courses)
    assert.ok(
      links.includes(
        `href="/courses/${context.id}/lessons/${id(201)}${query}"`,
      ),
    );
  const own = await open(route(1));
  assert.doesNotMatch(own, /class="mc[ "-]/);
});

await test("course lesson keeps its illustration but does not repeat the card cover", async (t) => {
  const open = await pages(t, { withCover: true });
  const html = await open(route(1));
  assert.ok(html.includes("Схема урока") && html.includes(id(801)));
  assert.ok(!html.includes("Служебная обложка") && !html.includes(id(800)));
});
await test("collection keeps the selected fan on its card and detail", async (t) => {
  const open = await pages(t);
  assert.match(await open("/courses/library"), /data-collection-cover="tools"/);
});

await test("the sidebar of a lesson names a lone chapter and the ones to come", async (t) => {
  const ready = {
    id: id(12),
    title: "Запись",
    lessons: [lesson(4)],
  };
  const side = (html: string) =>
    part(html, 'data-chapters="side"', "<!--/chapters-->");
  const lone = side(await (await pages(t, { entries: [ready] }))(route(4)));
  assert.match(lone, /Глава 1 из 1[^]*Запись[^]*0 из 1/);
  assert.doesNotMatch(lone, /data-chapter-toggle/);
  const later = { id: id(13), title: "Монтаж", lessons: [] };
  const more = side(
    await (
      await pages(t, { entries: [ready, later] })
    )(route(4)),
  );
  assert.match(more, /Глава 1 из 2/);
  assert.match(more, /class="cpc soon"[^]*?Монтаж[^]*?Скоро/);
});
