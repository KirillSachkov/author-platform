import assert from "node:assert/strict";
import { test } from "node:test";
import { latest, study, tools } from "../apps/web/home-blocks.js";
import type { HomeData } from "../apps/web/home-data.js";

const id = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const day = (n: number) => `2026-03-0${n}T12:00:00.000Z`;
const course = (n: number) => ({
  id: id(n),
  title: "Курс " + n,
  lessons: 8,
  modules: 1,
  cover: "first" as const,
  updated: false,
  club: true,
  stopped: null,
  publishedAt: day(n),
});
function home(): HomeData {
  return {
    cabinet: {
      author: false,
      email: null,
      club: { lifetime: true, expires: null, previous: null },
      mine: 0,
      lives: false,
      navigator: false,
      courses: [course(4)],
    },
    cards: [],
    news: [],
    lives: [],
    programme: null,
    community: null,
    seen: true,
    openedNews: new Set(),
  };
}

await test("Home mixes releases with lessons by date, omitting pins, unavailable and undated courses", () => {
  const data = home();
  data.cabinet.courses.push(course(7), { ...course(1), publishedAt: null });
  data.cards = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    id: id(n + 10),
    title: "Урок " + n,
    route: n === 6 ? null : (`/lessons/${id(n + 10)}` as const),
    fresh: false,
    unread: n === 9,
    open: true,
    club: true,
    saved: false,
    live: false,
    courses: [course(1)],
    course: "Курс 1",
    recent: null,
    received: [],
    repeat: null,
    fact: {
      kind: "text",
      minutes: 3,
      seconds: null,
      position: 0,
      publishedAt: day(n),
      files: [],
      topic: null,
      excerpt: null,
      image: null,
    },
  }));
  const pins = [
    "/courses/" + id(7),
    "/courses/" + id(1) + "/lessons/" + id(18),
  ].map((link, i) => ({
    link,
    id: id(i + 30),
    title: "Анонс",
    text: "Текст",
    pinned: true,
    publishedAt: day(9),
  }));
  const titles = (html: string) =>
    Array.from(html.matchAll(/<b>.*?((?:Курс|Урок) \d)<\/b>/g), (m) => m[1]);
  const html = latest(data, pins);
  assert.deepEqual(titles(html), [
    "Урок 9",
    "Урок 7",
    "Урок 5",
    "Урок 4",
    "Курс 4",
    "Урок 3",
    "Урок 2",
  ]);
  const absolute = (host: string) =>
    pins.map((pin) => ({
      ...pin,
      link: "https://" + host + pin.link + "?published=1",
    }));
  const local = { ...data, host: "school.example.test" };
  assert.deepEqual(titles(latest(local, absolute(local.host))), titles(html));
  assert.deepEqual(
    titles(latest(local, absolute("outside.example.test"))).slice(0, 2),
    ["Урок 9", "Урок 8"],
  );
  assert.match(html, /Не просмотрено[^<]*<\/i>Урок 9/);
  assert.match(html, /8 уроков/);
  assert.match(html, /Все новинки/);
  assert.deepEqual(titles(latest({ ...data, allLatest: true }, pins)), [
    ...titles(html),
    "Урок 1",
  ]);
});

await test("Home shows the first four, then at most two neighbours each way within the current chapter", () => {
  const data = home();
  const materials = Array.from({ length: 10 }, (_, i) => ({
    id: id(i + 10),
    title: "Шаг " + i,
    open: true,
    route: `/courses/${id(4)}/lessons/${id(i + 10)}` as const,
  }));
  const lessons = materials.map((m, i) => ({
    id: id(i + 20),
    materialId: m.id,
  }));
  data.programme = {
    ...course(4),
    full: true,
    materials,
    entries: [
      { id: id(41), title: "Основы", lessons: lessons.slice(0, 8) },
      { id: id(42), title: "Практика", lessons: lessons.slice(8) },
    ],
  };
  function show(at: number, started = true) {
    const resume = materials[at]!;
    data.cabinet.courses = [
      {
        ...course(4),
        progress: {
          visitedAt: started ? day(1) : null,
          resume,
          done: 0,
          total: 10,
          newLessons: [],
          missing: resume.id,
          completedAt: null,
        },
      },
    ];
    const html = study(data);
    assert.ok(html.includes('href="' + resume.route + '"'));
    return html
      .match(/<ol[^>]*>(.*?)<\/ol>/s)?.[1]
      ?.replace(/<[^>]*>/g, "")
      .replaceAll("Шаг ", "");
  }
  assert.equal(show(0, false), "0123…");
  assert.equal(show(0), "012…");
  assert.equal(show(4), "…23456…");
  assert.equal(show(7), "…567");
  assert.equal(show(8), "89");
  data.programme.entries = [
    lessons[0]!,
    { id: id(43), title: "Звук", lessons: lessons.slice(1, 8) },
    ...lessons.slice(8),
  ];
  assert.equal(show(0, false), "0");
  assert.equal(show(8), "89");
});

await test("Home offers the tools chosen by the author in their order, or nothing", () => {
  const tool = (n: number, kind: "system" | "skill") => ({
    bundleId: "sample-week",
    version: "2.0.0",
    id: "tool-" + n,
    title: "Инструмент <" + n + ">",
    kind,
    summary: "Зачем он нужен",
  });
  const order = (html: string) =>
    Array.from(html.matchAll(/set\/sample-week\/(tool-\d)"/g), (m) => m[1]);
  for (const count of [1, 6]) {
    const chosen = Array.from({ length: count }, (_, i) =>
      tool(count - i, i ? "skill" : "system"),
    );
    const html = tools({ ...home(), tools: chosen });
    assert.deepEqual(
      order(html),
      chosen.map((t) => t.id),
    );
    assert.match(html, /href="\/courses\/resources"[^>]*>Все инструменты/);
    assert.match(html, /Инструмент &lt;1&gt;<\/b><small>/);
  }
  assert.equal(tools({ ...home(), tools: [] }), "");
  // Without access or when the catalogue fails Home has no field at all.
  assert.equal(tools(home()), "");
});
