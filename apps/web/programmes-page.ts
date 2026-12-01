import { authorLivePage } from "./author-live-page.js";
import { guideWorkspace } from "../../packages/contracts/club-guides.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import { livePage, liveRoute, courseLives, readLives } from "./live-page.js";
import { liveFeed } from "../../packages/contracts/live.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import {
  authorPage,
  authorModes,
  previewBar,
  renameForm,
} from "./author-page.js";
import { composeNews } from "./author-news-page.js";
import {
  composeLink,
  newsCard,
  newsKind,
  newsList,
  newsRoute,
} from "./announcements-page.js";
import { knowledgePage, relatedRows } from "./knowledge-page.js";
import {
  backBar,
  cabinetOrNull,
  cabinetPage,
  hero,
  homeMenu,
  longDate,
  pagePolicy,
  type Section,
} from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { programmePage, lessonPage } from "./learner-page.js";
import { courseCard } from "./course-cards.js";
import { icon, artwork, workIcon } from "./graphics.js";
import { navigatorPage, readGuides } from "./guides-page.js";
import {
  knowledgeView,
  libraryReply,
  learnerProgrammeReply,
  publicationFact,
} from "../../packages/contracts/learning.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  course,
  courseSummary,
  lessonInfo,
} from "../../packages/contracts/programmes.js";
import { draft } from "../../packages/contracts/materials.js";
import { escapeHtml as h } from "./html.js";
import { readPostBody, readAuthorAccess } from "./auth-proxy.js";
import { lessonContent, serveMaterials } from "./materials-page.js";
const summaries = z.array(courseSummary);
// A state without its own screen in the design: the nearest approved card.
function noticePage(
  cabinet: Cabinet | null,
  title: string,
  body = "",
  section: Section = "courses",
) {
  return cabinetPage({
    title,
    cabinet,
    section,
    bars: backBar("Главная", "/"),
    body: `<div class="page narrow cpage"><div class="emptycard"><h1 class="bt">${h(title)}</h1>${body}</div></div>`,
    scripts: ["/programmes.js"],
  });
}
async function knowledgeCards(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/courses/knowledge", process.env.API_URL),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  ).catch(() => null);
  const parsed = knowledgeView.safeParse(
    reply?.ok ? await reply.json().catch(() => null) : null,
  );
  return parsed.success ? parsed.data.cards : [];
}
const byId = (cards: KnowledgeCard[]) => new Map(cards.map((c) => [c.id, c]));
const buttons =
  '<button type="button" data-up aria-label="Переместить выше">↑</button><button type="button" data-down aria-label="Переместить ниже">↓</button><button type="button" data-remove>Убрать</button>';
function edit(
  courseRow: z.infer<typeof course>,
  materials: z.infer<typeof lessonInfo>[],
) {
  const lesson = (p: {
    id: string;
    materialId: string;
    optional?: boolean | undefined;
  }) => {
    const m = materials.find((m) => m.id === p.materialId);
    if (!m) return "";
    const route = `/courses/${courseRow.id}/lessons/${m.id}`;
    const changed = m.released !== m.version;
    const state =
      m.released === null
        ? "Черновик"
        : changed
          ? "Есть черновые изменения"
          : "Опубликован";
    const modules = courseRow.entries.flatMap((e) =>
      "title" in e ? [`<option value="${e.id}">${h(e.title)}</option>`] : [],
    );
    return `<article draggable="true" data-id="${p.id}" data-material="${m.id}">
      <header class="author-row"><a href="${route}?edit=1">${h(m.title)}</a><small class="author-state">${state}</small></header>
      ${m.released === null ? "" : composeLink(courseRow.id, m.title, route)}
      <label><input type="checkbox" data-release data-version="${m.version}" ${changed ? "data-changed" : ""}>Выпустить</label>
      <details><summary>Положение и настройки</summary>
      <label><input type="checkbox" data-optional ${p.optional ? "checked" : ""}>Дополнительный материал</label>
      <div class="author-actions">${buttons}</div>
      <label>Перенести в <select data-move><option value="">Выбери уровень</option><option value="root">Плоский уровень</option>${modules.join("")}</select></label></details>
    </article>`;
  };
  return `<section id="editor" class="author-layout" data-course="${courseRow.id}" data-version="${courseRow.version}"><section><h2>Программа</h2><p class="author-summary">Черновик программы · версия ${courseRow.version}</p><div data-list="root">${courseRow.entries.map((e) => ("lessons" in e ? `<fieldset draggable="true" data-id="${e.id}" data-title="${h(e.title)}"><legend>${h(e.title)}</legend>${composeLink(courseRow.id, e.title, "/courses/" + courseRow.id)}${buttons}<div data-list="${e.id}">${e.lessons.map(lesson).join("")}</div></fieldset>` : lesson(e))).join("")}</div></section><aside class="author-panel"><h2>Настройки программы</h2>${renameForm(courseRow.title)}<form id="add-module"><label>Название модуля <input required maxlength="200" name="title"></label><button>Добавить модуль</button></form><form id="add-lesson"><label>Общий урок <select required name="materialId">${materials.map((m) => `<option value="${m.id}">${h(m.title)}</option>`).join("")}</select></label><button>Разместить существующий урок</button></form><form id="new-lesson"><label>Название нового урока <input required maxlength="200" name="title"></label><label>Текст <textarea maxlength="16000" name="text"></textarea></label><button>Добавить урок</button><button data-publish>Добавить и опубликовать</button></form><a href="/author/materials">Создать или изменить материал</a><p><button type="button" id="select-drafts">Выбрать все черновики</button><button id="publish-programme">Опубликовать структуру</button><button id="publish-lessons">Выпустить выбранные уроки</button></p>${composeLink(courseRow.id, courseRow.title, "/courses/" + courseRow.id)} <a href="/courses/${courseRow.id}?published=1">Открыть опубликованную программу</a></aside></section>`;
}
export async function serveCourses(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/courses", "http://localhost");
  const delivery = url.searchParams.get("delivery");
  if (
    req.method === "GET" &&
    /^\/lessons\/[0-9a-f-]{36}$/.test(url.pathname) &&
    z.uuid().safeParse(delivery).success
  ) {
    res
      .writeHead(303, {
        Location: url.pathname,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Set-Cookie":
          "publication_delivery=" +
          delivery +
          "; Path=/; HttpOnly; SameSite=Lax" +
          (process.env.STAND_TLS === "1" ? "; Secure" : ""),
      })
      .end();
    return;
  }
  const api = "/api/v1/courses";
  const headers = new Headers({
    Cookie: req.headers.cookie ?? "",
    "Content-Type": "application/json",
  });
  const request = (path: string, body?: string) =>
    fetch(new URL(path, process.env.API_URL), {
      headers,
      ...(body === undefined ? {} : { method: "POST", body }),
      redirect: "error",
    });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (url.pathname.startsWith("/api/v1/")) {
    let body;
    if (
      req.method === "POST" &&
      (url.pathname === api ||
        url.pathname === api + "/club" ||
        url.pathname === api + "/club/guides" ||
        url.pathname === api + "/news-preference" ||
        url.pathname.startsWith(api + "/live/") ||
        url.pathname.endsWith("/progress") ||
        url.pathname.endsWith("/bookmark"))
    ) {
      body = await readPostBody(req, res, 160000);
      if (body === undefined) return;
    } else if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    const r = await request(url.pathname + url.search, body);
    res.setHeader(
      "Content-Type",
      r.headers.get("content-type") ?? "application/json",
    );
    const disposition = r.headers.get("content-disposition");
    if (disposition) res.setHeader("Content-Disposition", disposition);
    res.writeHead(r.status).end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const cookie = req.headers.cookie ?? "";
  const cabinet = await cabinetOrNull(req.headers.cookie);
  const signIn =
    "/account?returnTo=" +
    encodeURIComponent(
      url.pathname +
        (url.searchParams.get("published") === "1" ? "?published=1" : ""),
    );
  const notice = (
    status: number,
    title: string,
    body = "",
    section?: Section,
  ) => res.writeHead(status).end(noticePage(cabinet, title, body, section));
  const enter = () =>
    res
      .writeHead(303, {
        Location: "/account?returnTo=" + encodeURIComponent(url.pathname),
      })
      .end();
  if (url.pathname === liveRoute || url.pathname.startsWith(liveRoute + "/")) {
    if (
      url.pathname !== liveRoute &&
      !z.uuid().safeParse(url.pathname.slice(liveRoute.length + 1)).success
    ) {
      notice(404, "Эфир недоступен", "", "home");
      return;
    }
    const r = await request("/api/v1" + url.pathname);
    if (!r.ok || !cabinet) {
      if (r.status === 401) enter();
      else notice(r.ok ? 503 : r.status, "Эфир недоступен", "", "home");
      return;
    }
    const items = liveFeed.parse(await r.json()).items;
    const detail = url.pathname !== liveRoute;
    if (
      !url.searchParams.has("preview") &&
      (await readAuthorAccess(req.headers.cookie)) === 200
    ) {
      const workspace = guideWorkspace.parse(
        await (
          await request(
            api + "/club/guides",
            JSON.stringify({ action: "list" }),
          )
        ).json(),
      );
      res.end(authorLivePage(items, detail, workspace.targets));
      return;
    }
    const recorded = items.some((e) => e.materials.length);
    res.end(
      livePage(
        items,
        cabinet,
        byId(recorded ? await knowledgeCards(cookie) : []),
        detail,
      ),
    );
    return;
  }
  if (url.pathname === newsRoute + "/new") {
    const author = await readAuthorAccess(req.headers.cookie);
    if (author !== 200) {
      notice(author, "Доступ закрыт", "", "home");
      return;
    }
    const [r, feed] = await Promise.all([
      request(api + "?published=1"),
      request("/api/v1" + newsRoute),
    ]);
    if (!r.ok) {
      res.writeHead(r.status).end();
      return;
    }
    const { courses } = z.object({ courses: summaries }).parse(await r.json());
    res.end(
      composeNews(
        courses,
        url.searchParams,
        feed.ok ? newsList(await feed.json()) : [],
      ),
    );
    return;
  }
  if (url.pathname === newsRoute || url.pathname.startsWith(newsRoute + "/")) {
    const detail = url.pathname !== newsRoute;
    const r = await request("/api/v1" + url.pathname + url.search);
    if (!r.ok) {
      if (r.status === 401) enter();
      else notice(r.status, "Объявление недоступно", "", "home");
      return;
    }
    const items = newsList(await r.json());
    const [item] = items;
    const q = url.searchParams.get("q") ?? "";
    const { cls, art, kicker } = newsKind(item ?? { link: null });
    res.end(
      cabinetPage({
        title: detail ? (item?.title ?? "Объявление") : "Объявления",
        cabinet,
        section: "home",
        bars: backBar(
          detail ? "Объявления" : "Главная",
          detail ? newsRoute : "/",
        ),
        menu: cabinet ? homeMenu(cabinet) : [],
        body:
          detail && item
            ? `<article class="page narrow cpage"><div class="newsart ${cls}" aria-hidden="true">${artwork("anDart-" + art)}</div><div class="mono mutc">${kicker} · ${longDate(item.publishedAt)}</div><h1 class="h1" style="margin-top: 6px">${h(item.title)}</h1><p class="body" style="white-space: pre-line">${h(item.text)}</p>${item.link ? `<a class="btn btn-acc" href="${h(item.link)}" rel="noreferrer">Открыть</a>` : ""}</article>`
            : `<div class="page cpage"><h1 class="h1">Объявления</h1><form class="srow" role="search"><div class="searchw">${icon("search")}<input class="search" type="search" name="q" value="${h(q)}" placeholder="Найти в объявлениях" aria-label="Поиск по объявлениям"></div></form>${items.length ? `<div class="anw"><div class="anD news">${items.map((n) => newsCard(n, false).replace(/<button[\s\S]*?<\/button>/, "")).join("")}</div></div>` : '<p class="empty">Объявлений пока нет</p>'}</div>`,
      }),
    );
    return;
  }
  const id = url.pathname.split("/")[2];
  const draftRoute =
    /^(?:\/courses\/([0-9a-f-]{36}))?\/lessons\/([0-9a-f-]{36})$/.exec(
      url.pathname,
    );
  const wantsDraft = ["edit", "preview"].some(
    (mode) => url.searchParams.get(mode) === "1",
  );
  if (
    draftRoute &&
    wantsDraft &&
    z.uuid().safeParse(draftRoute[2]).success &&
    (!draftRoute[1] || z.uuid().safeParse(draftRoute[1]).success)
  ) {
    return serveMaterials(
      req,
      res,
      "/author/materials/" + draftRoute[2],
      draftRoute[1],
    );
  }
  const isCourse = id && z.uuid().safeParse(id).success;
  const navigation = isCourse && url.pathname === `/courses/${id}/navigation`;
  const editing =
    isCourse &&
    url.pathname === "/courses/" + id &&
    !url.searchParams.has("published") &&
    (await readAuthorAccess(req.headers.cookie)) === 200;
  const r = editing
    ? await request(api, JSON.stringify({ action: "read", courseId: id }))
    : await request(
        "/api/v1" + (navigation ? `/courses/${id}` : url.pathname),
      ).catch(() => new Response(null, { status: 503 }));
  if (
    !r.ok &&
    url.pathname === "/courses/library" &&
    r.status >= 500 &&
    cabinet
  ) {
    res.writeHead(r.status).end(
      knowledgePage({
        cabinet,
        view: null,
        params: url.searchParams,
        files: [],
        history: [],
        guides: [],
        lives: [],
      }),
    );
    return;
  }
  if (!r.ok) {
    notice(
      r.status,
      r.status === 401
        ? "Войди, чтобы открыть курс"
        : r.status === 403
          ? "Нужен доступ к курсу"
          : r.status === 404
            ? "Публикация не найдена"
            : "Курс временно недоступен",
      r.status === 401
        ? `<a class="btn btn-pri" data-learning-sign-in href="${signIn}">Войти</a>`
        : r.status >= 500
          ? '<a class="btn btn-pri" href="">Повторить</a>'
          : "",
      url.pathname === "/courses/library" ? "knowledge" : "courses",
    );
    return;
  }
  const data: unknown = await r.json();
  if (!id) {
    const index = z
      .object({ courses: summaries, author: z.boolean() })
      .parse(data);
    const mine = url.searchParams.get("mine") === "1";
    // The author sees unpublished programmes beside the published cards.
    const published = new Set(cabinet?.courses.map((c) => c.id));
    const cards = (cabinet?.courses ?? []).filter(
      (c) => !mine || (c.progress?.visitedAt ?? null) !== null || !index.author,
    );
    const drafts = index.courses.filter((c) => !published.has(c.id));
    const segment = (label: string, route: string, on: boolean) =>
      `<a class="segb${on ? " on" : ""}" href="${route}"${on ? ' aria-current="true"' : ""}>${label}</a>`;
    const menu = [
      { label: "Все курсы", route: "/courses", on: !mine },
      { label: "Мои", route: "/courses?mine=1", on: mine },
    ];
    res.end(
      cabinetPage({
        title: "Курсы",
        cabinet,
        section: "courses",
        menu: cabinet ? menu : [],
        body: `<div class="page">${hero("Курсы", cabinet)}${cabinet ? `<div class="seg" style="margin-top: 8px; max-width: 420px">${menu.map((m) => segment(m.label, m.route, m.on)).join("")}</div>` : ""}${
          cards.length
            ? `<div class="ccards">${cards.map(courseCard).join("")}</div>`
            : `<div class="emptycard" style="margin-top: 16px"><div class="bt">Пока нет своих курсов</div>${mine ? '<a class="btn btn-pri" href="/courses">Все курсы</a>' : ""}</div>`
        }${
          index.author
            ? `${drafts.length ? `<div class="sechead"><h2 class="h2">Черновики программ</h2></div><div class="rows">${drafts.map((c) => `<a class="row" href="/courses/${c.id}"><span class="ic ic-mut">${workIcon("edit")}</span><span class="rt"><span class="rtitle">${h(c.title)}</span><span class="rsub">Не опубликована</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>` : ""}<div class="sechead"><h2 class="h2">Новая программа</h2></div><form id="create-course" class="srow"><input class="inp" name="title" required maxlength="200" placeholder="Название курса" aria-label="Название курса"><button class="btn btn-pri" style="width: auto; min-height: 52px">Создать</button></form>`
            : ""
        }</div>`,
        scripts: ["/programmes.js"],
      }),
    );
    return;
  }
  if (url.pathname === "/courses/library") {
    if (!cabinet) {
      notice(503, "Кабинет временно недоступен", "", "knowledge");
      return;
    }
    const result = libraryReply.parse(data);
    const query = new URLSearchParams();
    for (const key of ["q", "filter"]) {
      const value = url.searchParams.get(key);
      if (value && value !== "live") query.set(key, value);
    }
    const [response, guides, lives] = await Promise.all([
      request(api + "/knowledge?" + query.toString()).catch(() => null),
      readGuides(cookie).catch(() => []),
      readLives(cookie).catch(() => []),
    ]);
    const files = result.botFiles.filter(
      (file) =>
        url.searchParams.get("filter") !== "saved" &&
        file.title
          .toLocaleLowerCase("ru")
          .includes(
            (url.searchParams.get("q") ?? "").trim().toLocaleLowerCase("ru"),
          ),
    );
    res.end(
      knowledgePage({
        cabinet,
        view: response?.ok ? await response.json().catch(() => null) : null,
        params: url.searchParams,
        files,
        history: result.materials,
        guides,
        lives,
      }),
    );
    return;
  }
  if (editing) {
    const result = programmeDraft.parse(data);
    res.end(
      url.searchParams.get("preview") === "1"
        ? programmePage({
            course: previewProgramme(result),
            cabinet,
            author: false,
            preview: previewBar(url.pathname),
          })
        : authorPage(
            result.course.title,
            edit(result.course, result.materials),
            authorModes(url.pathname, false),
          ),
    );
    return;
  }
  if (url.pathname.includes("/lessons/")) {
    const reply = z
      .object({
        programme: learnerProgrammeReply.nullable().default(null),
        material: draft,
        author: z.boolean(),
        completed: z.boolean().nullable(),
        saved: z.boolean().nullable().optional(),
        needsTelegramLink: z.boolean().optional(),
        fact: publicationFact.optional(),
        club: z.boolean().default(false),
        received: z.array(z.string()).default([]),
      })
      .parse(data);
    const { material, fact } = reply;
    const standalone = url.pathname.startsWith("/lessons/");
    const fromGuide = z.uuid().safeParse(url.searchParams.get("fromGuide"));
    const guideCourse = z.uuid().safeParse(url.searchParams.get("guideCourse"));
    const guide = fromGuide.success
      ? (
          await readGuides(
            cookie,
            guideCourse.success ? guideCourse.data : undefined,
          ).catch(() => [])
        ).find((g) => g.id === fromGuide.data)
      : undefined;
    const related =
      standalone && cabinet && fact?.topic
        ? relatedRows(await knowledgeCards(cookie), material.id, fact.topic)
        : "";
    res.end(
      lessonPage({
        title: material.title,
        id: material.id,
        routeCourse: standalone ? null : id,
        programme: reply.programme,
        cabinet,
        content: lessonContent(
          material,
          standalone ? "/api/v1/lessons" : api + "/" + id + "/lessons",
          reply.programme?.materials.find((m) => m.id === material.id)?.fact ??
            fact,
        ),
        signIn,
        completed: reply.completed,
        saved: reply.saved ?? null,
        needsTelegramLink: reply.needsTelegramLink ?? false,
        fact,
        club: reply.club,
        received: reply.received[0],
        author: reply.author,
        related,
        ...(guide
          ? {
              guide: {
                title: guide.title,
                route:
                  guide.kind === "collection"
                    ? "/club/collections/" + guide.id
                    : guideCourse.success
                      ? `/courses/${guideCourse.data}/navigation`
                      : "/club/navigation",
              },
            }
          : {}),
      }),
    );
    return;
  }
  const result = learnerProgrammeReply
    .extend({ author: z.boolean() })
    .parse(data);
  const guides =
    result.full && cabinet
      ? await readGuides(cookie, result.id).catch(() => [])
      : [];
  if (navigation) {
    if (!cabinet) enter();
    else res.end(navigatorPage(guides, cabinet, result));
    return;
  }
  const lives = cabinet ? await readLives(cookie).catch(() => []) : [];
  const tab = url.searchParams.get("tab");
  res.end(
    programmePage({
      course: result,
      cabinet,
      author: result.author,
      tab: tab === "materials" || tab === "lives" ? tab : "programme",
      query: url.searchParams.get("q")?.trim() ?? "",
      topic: url.searchParams.get("topic") ?? "",
      guide: guides.some((g) => g.kind === "navigation"),
      lives: courseLives(
        lives,
        result.id,
        byId(
          tab === "lives" && lives.some((e) => e.materials.length)
            ? await knowledgeCards(cookie)
            : [],
        ),
      ),
    }),
  );
}
