// Synthetic author and learner pages of the built web, shared by the browser test and the review pictures.
// The web is started from dist/ of the current directory. Playwright comes from BROWSER_TOOLS.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import { json, readJson, startWebFixture } from "./web-auth.fixture.ts";

export const need = createRequire(
  join(process.env.BROWSER_TOOLS ?? ".", "package.json"),
);
const built = createRequire(join(process.cwd(), "dist", "package.json"));
// A reader page outside the main sections, rendered by the same build as the fixture.
export function pageWithoutSection() {
  const { cabinetPage } = built("./apps/web/cabinet-shell.js");
  const cabinet = {
    email: null, author: false, club: { lifetime: true, expires: null, previous: null },
    courses: [], mine: 0, lives: false, navigator: false,
  };
  return cabinetPage({ cabinet, title: "Страница", body: "" });
}

export const { chromium, firefox, webkit } = need("playwright");
export const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
export const course = id(1);
export const guide = id(2);
export const lesson = (n) => ({ id: id(100 + n), materialId: id(200 + n) });
export const outline = () => [
  { id: id(11), title: "Подготовка", lessons: [1, 2, 3].map(lesson) },
  { id: id(12), title: "Запись", lessons: [lesson(4)] },
  { id: id(13), title: "Монтаж", lessons: [] },
  lesson(5),
];
export async function open(t, options = {}) {
  const state = {
    entries: options.entries ?? outline(),
    version: 1,
    saves: 0,
    sections: [
      {
        title: "Сначала",
        steps: [1, 2, 3].map((n) => ({ kind: "material", id: id(200 + n) })),
      },
      { title: "Потом", steps: [{ kind: "material", id: id(204) }] },
    ],
    refuse: false,
  };
  const guideView = () => ({
    id: guide,
    kind: "navigation",
    scope: null,
    version: state.version,
    draft: { title: "Навигация", sections: state.sections },
    published: null,
  });
  const web = await startWebFixture(async (req, res) => {
    const path = new URL(req.url, "http://api").pathname;
    if (path === "/api/v1/commerce/club-windows") {
      const { windowsReply } = built("./tests/crm.fixture.js");
      return json(res, 200, windowsReply((await readJson(req)).action));
    }
    if (path === "/api/v1/crm") {
      const { crmReply } = built("./tests/crm.fixture.js");
      return json(res, 200, crmReply(await readJson(req), new Date("2026-01-15T12:00:00Z")));
    }
    if (path === "/api/v1/author")
      return json(res, 200, {
        accountId: "author",
        email: "author@example.test",
        role: "author",
      });
    if (path === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "author@example.test",
        author: true,
        club: { expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    if(path==="/api/v1/courses/resources"){
      const command=await readJson(req);
      if(command.action==="resources")return json(res,200,{resources:state.resources??[]});
      if(command.action==="saveResource")state.resourceCommand=command;
      if(command.action==="saveResource")state.resources=[{id:id(890),version:1,draft:command.draft,published:null}];
      else{
       const row=state.resources[0];
       assert.equal(row.version,command.version);
       row.published=command.action==="publishResource"?row.draft:null;
       row.version++;
      }
      return json(res,200,state.resources[0]);
    }
    if (path === "/api/v1/courses/library")
      return json(res, 200, { courses: [], materials: [], purchases: [] });
    if (path === "/api/v1/courses/knowledge") {
      if (options.slow) await options.slow();
      return json(res, 200, {
        topics: options.topics ?? [],
        programmes: [{ id: course, title: "Подкаст" }],
        cards: [],
      });
    }
    if (path === "/api/v1/courses/live") return json(res, 200, { items: [] });
    if (path === "/api/v1/courses/club/guides") {
      const command = await readJson(req);
      if (command.action === "save") {
        state.version++;
        state.sections = command.draft.sections;
        return json(res, 200, guideView());
      }
      return json(res, 200, {
        guides: [guideView()],
        selections: [],
        targets: [1, 2, 3, 4].map((n) => ({
          kind: "material",
          id: id(200 + n),
          title: "Материал " + n,
          route: "/lessons/" + id(200 + n),
        })),
      });
    }
    if (path === "/api/v1/courses") {
      const command = await readJson(req);
      if (command.action === "save") {
        if (state.refuse) return json(res, 409, { error: "conflict" });
        assert.equal(command.version, state.version);
        state.saves++;
        state.version++;
        state.entries = command.entries;
        return json(res, 200, {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        });
      }
      return json(res, 200, {
        course: {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        },
        materials: Array.from({ length: 40 }, (_, i) => ({
          id: id(201 + i),
          title: "Урок " + (i + 1),
          version: 1,
          released: 1,
          generation: 0,
          open: false,
        })),
      });
    }
    return json(res, 404, { error: "not_found" });
  });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: options.desktop
      ? { width: 1440, height: 900 }
      : { width: 390, height: 844 },
    hasTouch: !options.desktop,
    isMobile: !options.desktop,
    locale: "ru-RU",
  });
  await context.addCookies([
    { name: "session", value: "author", url: web.url },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  t.after(async () => {
    await browser.close();
    await web.close();
    assert.deepEqual(errors, []);
  });
  const touches = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    touches.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: ["touchEnd", "touchCancel"].includes(type)
        ? []
        : [{ x, y, id: 1 }],
    });
  return { web, page, touch, state };
}
// A learner's course: a lesson outside modules, two modules and long titles.
export const learner = id(30);
export const lessonTitles = [
  "Как проходить курс и что приготовить до первого урока",
  "Портрет слушателя по трём настоящим разговорам",
  "Первый дубль: записать себя и спокойно это послушать",
  "Как выбрать комнату и убрать эхо без поролона на стенах",
  "Что делать, если запись оборвалась на середине разговора",
  "Итог курса: твой план на следующий сезон",
];
export async function openCourse(t, { funnel = false, localRoles = false, authorChat, membership = false, community, clubWindow = false, withTopics = false, additionalCourses = [], withCover = false, secondCourse = false, longChapter = false, author = false, lessonCards = false, flat = false, rich = false, shortLesson, engine = chromium, ...options } = {}) {
  const state = {
    done: new Set([1]),
    saved: new Set(),
    failMark: false,
    failLibrary: false,
    lives: [],
    membership,
    author,
  };
  const place = (n) => ({ id: id(300 + n), materialId: id(400 + n) });
  const entries = flat
    ? [1, 2, 3, 4, 5, 6].map(place)
    : [
        place(1),
        {
          id: id(31),
          title: "Замысел: о чём говорить и для кого",
          lessons: (longChapter ? [2, ...Array.from({ length: 10 }, (_, i) => i + 7), 3] : [2, 3]).map(place),
        },
        {
          id: id(32),
          title: "Запись дома: чистый звук и ровный свет без студии",
          lessons: [4, 5].map(place),
        },
        place(6),
      ];
  const path = (n) => `/courses/${learner}/lessons/${id(400 + n)}`;
  const programme = () => ({
    id: learner,
    title: "Подкаст и видео с нуля: от идеи выпуска до постоянной аудитории",
    entries,
    materials: (longChapter ? [...lessonTitles, ...Array.from({length:10}, (_,i)=> "Упражнение " + (i+1) + " по работе со звуком")] : lessonTitles).map((title, i) => ({
      id: id(401 + i),
      ...(rich && i === 0 ? {route:path(1) + "#video-" + id(501)} : {}),
      ...(rich && i === 0 ? {fact:{kind:"text",excerpt:null,files:[],minutes:1,publishedAt:"2026-12-01T10:00:00.000Z",seconds:null,position:0,topic:null,image:null}} : {}),
      title,
      open: true,
      completed: state.done.has(i + 1),
    })),
    full: true,
    cover: "first",
    progress: {
      done: state.done.size,
      total: 6,
      completedAt: null,
      visitedAt: "2026-12-01T10:00:00.000Z",
      newLessons: [],
      missing: null,
      resume: {
        id: id(403),
        title: lessonTitles[2],
        open: true,
        route: path(3),
      },
    },
  });
  const web = await startWebFixture(async (req, res) => {
    const url = new URL(req.url, "http://api").pathname;
    if (state.draft && author && url === "/api/v1/author")
      return json(res,200,{accountId:"author",email:"author@example.test",role:"author"});
    if (state.draft && url === "/api/v1/materials") {
      const command = await readJson(req);
      const draft = state.draft;
      if (command.action === "read") return json(res,200,{draft,usages:[]});
      if (command.action === "edit") {
        const block = draft.blocks.find(b => b.id === command.blockId);
        if (command.body.cover && draft.blocks.some(b => b !== block && b.body.cover))
          return json(res,409,{error:"cover_exists"});
        block.body = command.body;
        block.version++;
        return json(res,200,{draft});
      }
    }
    const lesson = Number(
      /lessons\/[0-9a-f-]*(\d{2})(?:\/|$)/.exec(url)?.[1] ?? 0,
    );
    if (community && ["/api/v1/community/club", "/api/v1/community/mine"].includes(url))
      return json(res, 200, community);
    if (url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "learner@example.test",
        author: state.author,
        club: { expires: null, previous: null, ...(state.membership ? { lifetime: true } : {}) },
        mine: 0,
        lives: true,
        navigator: false,
        courses: [
          {
            id: learner,
            title: "Подкаст и видео с нуля",
            cover: "first",
            modules: 2,
            lessons: 6,
            club: false,
            updated: false,
            progress: programme().progress,
            stopped: null,
          },
          ...additionalCourses,
          ...(secondCourse ? [{
            id: id(799), title: "Звук", cover: "first", modules: 1, lessons: 4,
            club: false, updated: false, stopped: null,
          }] : []),
        ],
      });
    if (url === "/api/v1/account")
      return json(res, 200, {
        accountId: "learner",
        email: "learner@example.test",
        role: "buyer",
      });
    if (url === "/api/v1/courses" || url === "/api/v1/commerce/orders")
      return json(res, 200, []);
    if (url === "/api/v1/courses/club-library/featured")
      return json(res,200,{tools:state.featured??[]});
    if (url === "/api/v1/courses/club-library/catalogue")
      return json(res,200,{bundles:(state.bundles??[]).map(({format,access,components,...rest})=>({
        ...rest,components:components.map(({instructions,examples,...part})=>part)
      })),bookmarks:state.libraryMarks??[]});
    if (url === "/api/v1/courses/club-library/file" && state.libraryFile) {
      const file = state.libraryFile(await readJson(req));
      return file ? json(res,200,file) : json(res,403,{error:"club_required"});
    }
    if (url === "/api/v1/courses/club-library/files") {
      const target=await readJson(req);
      if(state.libraryFiles)return json(res,200,state.libraryFiles(target));
      const {id:key,componentId}=target;
      const bundle=state.bundles.find(b=>b.id===key);
      return json(res,200,{bundle:{...bundle,components:bundle.components.filter(c=>c.id===componentId)},files:[{path:"notes.txt",sha256:"a".repeat(64)}]});
    }
    if (url === "/api/v1/courses/resources") {
      if(req.method==="POST"){
        const {action,id:key,saved}=await readJson(req);
        if(action==="resources")return state.catalogueDown?json(res,503,{}):json(res,200,{resources:state.cards??[]});
        state.resourceSaved=saved?key:null;
        return json(res,200,{id:key,saved});
      }
      return json(res,200,{resources:[
        {id:id(890),title:"Студия света",url:"https://example.test/lamp",type:"Приложение",description:"Настроить свет для записи.",topics:["Инструменты автора","Дизайн"],tip:"Проверь свет.",saved:state.resourceSaved===id(890)},
        {id:id(891),title:"Сценарии",url:"https://git.example.test/team/tool",type:"Репозиторий",description:"Подготовить окружение.",topics:["Агенты"],saved:false}
      ]});
    }
    if (url === "/api/v1/courses/library") {
      if (state.failLibrary) return json(res, 503, { error: "unavailable" });
      return json(res, 200, { courses: [], materials: [], purchases: [],
        botFiles: funnel ? [{id:"a".repeat(64),title:"План выпуска",content:"Запись"}] : [] });
    }
    if (url === "/api/v1/courses/knowledge")
      return json(res, 200, { topics: withTopics ? ["Монтаж","Звук"] : [], programmes: [], cards: lessonCards ? lessonTitles.map((title,i)=>({
        fact: withTopics || (withCover && i === 0) ? {
          kind: "video", excerpt: "Описание записи", files: [], minutes: 1,
          publishedAt: null, seconds: 60, position: 0, topic: withTopics ? (i<2?"Монтаж":"Звук") : null, image: id(901),
        } : undefined,
        title,id:id(401+i),route:path(i+1),saved:state.saved.has(i+1),course:null,
        open:true,recent:null,repeat:null,funnel:funnel && !i,
        received:funnel && !i ? [{source:"sample",active:true,expires:null,renewable:false}] : [],
      })) : [] });
    if (state.news && url === "/api/v1/courses/announcements") return json(res, 200, { items: state.news });
    if (url.startsWith("/api/v1/courses/live/"))
      return json(res, 200, { items: state.lives.filter((live) => url.endsWith(live.id)) });
    if (url === "/api/v1/courses/live") return json(res, 200, { items: state.lives });
    if (url.endsWith("/progress")) {
      const body = await readJson(req);
      if (!("completed" in body)) return json(res, 200, { visitId: id(1) });
      if (state.failMark) return json(res, 500, { error: "unavailable" });
      state.done[body.completed ? "add" : "delete"](lesson);
      return json(res, 200, {});
    }
    if (url.endsWith("/bookmark")) {
      const { saved } = await readJson(req);
      state.saved[saved ? "add" : "delete"](lesson);
      return json(res, 200, { saved });
    }
    if (lesson)
      return json(res, 200, {
        resources: state.lessonResources,
        programme: funnel ? null : programme(),
        received: funnel ? [{at:"2026-03-01",personal:false}] : [],
        material: {
          id: id(400 + lesson),
          title: funnel ? "Как записать первый выпуск подкаста дома" : lessonTitles[lesson - 1],
          blocks: state.lessonBlocks ?? (rich ? [
            {kind:"text", style:"markdown", text:"> [!note]+ О занятии\n> Введение\n\n[К заданию](#задание)"},
            {kind:"text",style:"markdown",text:"Запись урока"},
            {kind:"text", style:"step", text:"Как записать звук?"},
            {kind:"text", style:"markdown", text:"## Ответ\n\n- [Справка](https://example.org/)\n\n~~~js\nlet n = 1\n~~~"},
            {kind:"image", text:"Схема", assetId:id(900)},
            {kind:"text", style:"markdown", text:"## Задание\n\nПопробуй сам."},
          ].map((body,i)=>({body,id:id(500+i),version:1,alternatives:[]})) : Array.from({ length: lesson === shortLesson ? 1 : 12 }, (_, i) => ({
            id: id(500 + i),
            version: 1,
            body: {
              kind: "text",
              style: "paragraph",
              text: "Запиши короткую пробу и послушай её на другой день. ".repeat(
                4,
              ),
            },
            alternatives: [],
          }))),
        },
        author: false,
        completed: state.done.has(lesson),
        saved: state.saved.has(lesson),
      });
    if (url === "/api/v1/courses/" + learner)
      return json(res, 200, { ...programme(), author: false });
    return json(res, 404, { error: "not_found" });
  }, { CLUB_AUTHOR_CHAT: authorChat ?? "",
    ...(localRoles ? { PLATFORM_VERIFICATION: "local", STAND_ROLE_KEY: "synthetic-key" } : {}),
    STAND_RECORDING_LINKS: JSON.stringify(rich ? {[id(501)]:{
      material:id(401),publishedAt:"2026-12-01T10:00:00.000Z",url:"https://example.org/lesson",
      digest:createHash("sha256").update("Запись урока").digest("hex"),
      chapters:[{start:75,title:"Настройки"}]
    }} : {}) });
  const browser = await engine.launch(
    engine === chromium && process.env.CHROME ? { executablePath: process.env.CHROME } : {},
  );
  t.after(async () => {
    await browser.close();
    await web.close();
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...options,
  });
  await context.addCookies([{ name: "learner", value: "1", url: web.url }]);
  // The window about the community covers the page a scenario works on.
  if (!clubWindow)
    await context.addInitScript(() =>
      localStorage.setItem("club-window", new Date().toLocaleDateString("sv")),
    );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return {
    page,
    context,
    state,
    path,
    go: (to) => page.goto(web.url + to),
    programme: `/courses/${learner}?published=1`,
  };
}
