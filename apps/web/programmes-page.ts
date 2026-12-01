import { authorLivePage } from "./author-live-page.js";
import {
  guideWorkspace,
  type Guide,
} from "../../packages/contracts/club-guides.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import { livePage, liveRoute, courseLives, readLives } from "./live-page.js";
import { liveFeed } from "../../packages/contracts/live.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import {
  authorBar,
  dialog,
  editPage,
  field,
  handle,
  menu,
  opener,
  option,
  previewBar,
  saveTitle,
  select,
  titleField,
} from "./author-page.js";
import { composeNews } from "./author-news-page.js";
import {
  composeLink,
  newsCard,
  newsKind,
  newsList,
  newsRoute,
} from "./announcements-page.js";
import { communityView } from "../../packages/contracts/community.js";
import { knowledgePage, relatedRows } from "./knowledge-page.js";
import {
  backBar,
  cabinetOrNull,
  cabinetPage,
  hero,
  homeMenu,
  longDate,
  lessonPolicy,
  plural,
  type Section,
} from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { programmePage, lessonPage } from "./learner-page.js";
import { courseCard, lessonsCount, ownCourses } from "./course-cards.js";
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
  cover,
  lessonInfo,
  placements,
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
const retry = '<a class="btn btn-pri" href="">Повторить</a>';
const byId = (cards: KnowledgeCard[]) => new Map(cards.map((c) => [c.id, c]));
async function readWorkspace(
  request: (path: string, body: string) => Promise<Response>,
) {
  const reply = await request(
    "/api/v1/courses/club/guides",
    JSON.stringify({ action: "list" }),
  ).catch(() => null);
  const parsed = guideWorkspace.safeParse(
    reply?.ok ? await reply.json().catch(() => null) : null,
  );
  return parsed.success ? parsed.data : null;
}
function edit(
  courseRow: z.infer<typeof course>,
  materials: z.infer<typeof lessonInfo>[],
  guides: Guide[],
  planned: number,
) {
  const base = "/courses/" + courseRow.id;
  const facts = new Map(materials.map((m) => [m.id, m]));
  const modules = courseRow.entries.flatMap((e) =>
    "title" in e ? [option(e.id, e.title)] : [],
  );
  const order =
    '<button type="button" data-up>Переместить выше</button><button type="button" data-down>Переместить ниже</button>';
  const remove = '<button type="button" data-remove>Убрать</button>';
  const lesson = (p: {
    id: string;
    materialId: string;
    optional?: boolean | undefined;
  }) => {
    const m = facts.get(p.materialId);
    if (!m) return "";
    const route = `${base}/lessons/${m.id}`;
    const state =
      m.released === null
        ? '<span class="badge draft">Черновик</span>'
        : m.released !== m.version
          ? '<span class="badge draft">Есть правки</span>'
          : "";
    return `<div class="erow" draggable="true" data-id="${p.id}" data-material="${m.id}">${handle(m.title)}<span class="pl" style="width: 34px; height: 34px">${workIcon(m.video ? "video" : "text", 17)}</span><a class="rt" href="${route}?edit=1"><span class="rtt" style="font-size: 14.5px">${h(m.title)}</span>${p.optional ? '<span class="rts">Дополнительный материал</span>' : ""}</a>${state}${menu(`Действия с уроком «${m.title}»`, `${order}<label>Перенести в <select data-move><option value="">Выбери уровень</option><option value="root">Вне модулей</option>${modules.join("")}</select></label><label><input type="checkbox" data-optional${p.optional ? " checked" : ""}> Дополнительный материал</label>${m.released === null ? "" : composeLink(courseRow.id, m.title, route)}${remove}`)}</div>`;
  };
  const cardStyle = 'class="card" style="padding: 10px 14px; margin-top: 10px"';
  let number = 0;
  const programme = courseRow.entries
    .map((e) =>
      "lessons" in e
        ? `<div ${cardStyle} draggable="true" data-id="${e.id}" data-title="${h(e.title)}"><div class="erow" style="border: 0">${handle(e.title)}<span class="mnum">${++number}</span><span class="rt"><span class="rtt">${h(e.title)}</span><span class="rts">${lessonsCount(e.lessons.length)}</span></span>${menu(`Действия с модулем «${e.title}»`, order + composeLink(courseRow.id, e.title, base) + remove)}</div><div data-list="${e.id}">${e.lessons.map(lesson).join("")}</div><button type="button" class="addb" style="margin: 8px 0 4px" data-open-dialog="add-item" data-destination="${e.id}">${workIcon("plus", 16)}Урок или материал</button></div>`
        : lesson(e).replace(
            '<div class="erow"',
            `<div ${cardStyle.replace('class="card"', 'class="card erow"')}`,
          ),
    )
    .join("");
  const placed = new Set(
    placements(courseRow.entries).map((p) => p.materialId),
  );
  const changed = materials.filter(
    (m) => placed.has(m.id) && m.released !== m.version,
  );
  const structure =
    Boolean(courseRow.renamed) ||
    Boolean(courseRow.coverChanged) ||
    JSON.stringify(courseRow.entries) !== JSON.stringify(courseRow.published);
  const count = changed.length + (structure ? 1 : 0);
  const state = count
    ? plural(count, ["изменение", "изменения", "изменений"]) + " · черновик"
    : "всё опубликовано";
  const navigation = guides.find((g) => g.scope === courseRow.id);
  const settingsRow = (
    tone: string,
    mark: string,
    title: string,
    note: string,
    link: string,
  ) =>
    `<div class="row" style="padding: 10px 0 0"><span class="pl${tone}">${workIcon(mark, 18)}</span><span class="rt"><span class="rtt">${title}</span><span class="rts">${note}</span></span>${link}</div>`;
  const settings = `<div class="card" style="display: flex; flex-direction: column; gap: 14px"><h2 class="h2">Настройки курса</h2>${settingsRow(" gold", "sign", "Навигация по курсу", navigation ? plural(navigation.draft.sections.length, ["раздел", "раздела", "разделов"]) : "Нет", `<a class="link" href="/club?edit=${navigation?.id ?? "1"}">${navigation ? "Изменить" : "Создать"}</a>`)}${settingsRow("", "live", "Эфиры курса", plural(planned, ["запланирован", "запланировано", "запланировано"]), '<a class="link" href="/courses/live">Открыть</a>')}${settingsRow("", "eye", "Страница ученика", courseRow.published ? "Опубликована" : "Не опубликована", `<a class="link" href="${base}?published=1">Открыть</a>`)}${settingsRow("", "bell", "Объявление о курсе", "На главной и в Telegram", composeLink(courseRow.id, courseRow.title, base, "Объявить"))}</div>`;
  const coverNames = {
    first: "Микрофон",
    sound: "Звук",
    light: "Свет",
    free: "Телефон",
  };
  const covers = cover.options
    .map(
      (key) =>
        `<button type="button" class="cvb" data-cover="${key}" aria-pressed="${key === courseRow.cover}" aria-label="Обложка «${coverNames[key]}»">${artwork("work-cover-" + key)}</button>`,
    )
    .join("");
  const destinations = `${option("root", "Вне модулей")}${modules.join("")}`;
  const dialogs =
    dialog(
      "add-item",
      "Урок или материал",
      `<form id="new-lesson">${field("Название нового урока", '<input class="inp" required maxlength="200" name="title">')}${field("Текст", '<textarea class="inp big" maxlength="16000" name="text"></textarea>')}${field("Где", select("destination", destinations, "data-destination-select"))}<div class="edlgb"><button class="btn sm acc">Добавить урок</button><button class="btn sm sec" data-publish>Добавить и опубликовать</button></div></form><form id="add-lesson">${field("Готовый материал", select("materialId", materials.map((m) => option(m.id, m.title)).join(""), "required"))}<input type="hidden" name="destination" value="root"><div class="edlgb"><button class="btn sm sec">Разместить</button><a class="link" href="/author/materials">Все материалы</a></div></form>`,
    ) +
    dialog(
      "add-module-dialog",
      "Новый модуль",
      `<form id="add-module">${field("Название модуля", '<input class="inp" required maxlength="200" name="title">')}<div class="edlgb"><button class="btn sm acc">Добавить модуль</button></div></form>`,
    ) +
    dialog(
      "publication",
      "Публикация",
      `<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Структура программы</span><span class="rts">${structure ? "Есть изменения" : courseRow.published ? "Опубликована" : "Не опубликована"} · версия ${courseRow.version}</span></span><button type="button" class="btn sm acc" id="publish-programme">Опубликовать структуру</button></div>${
        changed.length
          ? `<div class="rows">${changed.map((m) => `<label class="row" data-material="${m.id}"><input type="checkbox" data-release data-changed data-version="${m.version}"><span class="rt"><span class="rtt">${h(m.title)}</span><span class="rts">${m.released === null ? "Черновик" : "Есть правки"}</span></span></label>`).join("")}</div><div class="edlgb"><button type="button" class="btn sm sec" id="select-drafts">Выбрать все черновики</button><button type="button" class="btn sm pri" id="publish-lessons">Выпустить выбранные уроки</button></div>`
          : '<p class="fine">Все размещённые уроки выпущены.</p>'
      }`,
    );
  return `${authorBar(base, false)}<div class="pubbar" style="display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--bd); background: var(--card)"><span class="mono mut" style="flex: 1">${state}</span><button type="button" class="btn sm acc" data-open-dialog="publication">Опубликовать</button></div><div class="pg" id="editor" data-course="${courseRow.id}" data-version="${courseRow.version}"><div class="two"><div><div class="ed"><span class="edl">обложка</span><span class="cover" style="position: relative">${artwork("work-cover-" + courseRow.cover)}</span><div style="display: flex; gap: 8px; margin-top: 8px"><button type="button" class="btn sm sec" data-toggle="covers" aria-expanded="false" aria-controls="covers">${workIcon("image", 16)}Заменить</button></div><div class="cvbs" id="covers" hidden>${covers}</div></div><form class="ed" style="margin-top: 18px" id="rename-programme"><span class="edl">название</span>${titleField(courseRow.title)}${saveTitle}</form><div class="sh"><h2 class="h2">Программа</h2></div><div data-list="root">${programme}</div><div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap">${opener("add-module-dialog", "plus", "Модуль")}${opener("add-item", "clip", "Материал вне модуля", 'data-destination="root"')}</div></div><div class="aside edside">${settings}</div></div>${dialogs}</div>`;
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
  res.setHeader("Content-Security-Policy", lessonPolicy);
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
      const workspace = await readWorkspace(request);
      res.end(authorLivePage(items, detail, workspace?.targets ?? []));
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
        await readWorkspace(request).then((w) => w?.targets ?? []),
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
    if (cabinet?.unavailable) {
      notice(503, "Курсы временно недоступны", retry);
      return;
    }
    const mine = url.searchParams.get("mine") === "1";
    // The author sees unpublished programmes beside the published cards.
    const published = new Set(cabinet?.courses.map((c) => c.id));
    const all = cabinet?.courses ?? [];
    const cards = mine ? ownCourses(all) : all;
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
            : `<div class="emptycard" style="margin-top: 16px"><div class="bt">${mine ? "Пока нет своих курсов" : "Опубликованных курсов пока нет"}</div>${mine ? '<a class="btn btn-pri" href="/courses">Все курсы</a>' : ""}</div>`
        }${
          index.author
            ? `<section class="azone" aria-label="Область автора"><div class="azh">${workIcon("edit", 16)}<b>Область автора</b><span>Ученики этого не видят</span></div>${drafts.length ? `<div class="sechead"><h2 class="h2">Черновики программ</h2></div><div class="rows">${drafts.map((c) => `<a class="row" href="/courses/${c.id}"><span class="ic ic-mut">${workIcon("edit")}</span><span class="rt"><span class="rtitle">${h(c.title)}</span><span class="rsub">Не опубликована</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>` : ""}<div class="sechead"><h2 class="h2">Новая программа</h2></div><form id="create-course" class="srow"><input class="inp" name="title" required maxlength="200" placeholder="Название курса" aria-label="Название курса"><button class="btn btn-pri" style="width: auto; min-height: 52px">Создать</button></form></section>`
            : ""
        }</div>`,
        scripts: ["/programmes.js"],
      }),
    );
    return;
  }
  if (url.pathname === "/courses/library") {
    if (!cabinet || cabinet.unavailable) {
      notice(503, "Кабинет временно недоступен", retry, "knowledge");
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
        : editPage({
            title: result.course.title,
            active: "courses",
            tabs: true,
            body: edit(
              result.course,
              result.materials,
              await readWorkspace(request).then((w) => w?.guides ?? []),
              await readLives(cookie)
                .then(
                  (lives) =>
                    lives.filter(
                      (e) => e.courseId === result.course.id && !e.started,
                    ).length,
                )
                .catch(() => 0),
            ),
          }),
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
        received: z
          .array(z.object({ at: z.string(), personal: z.boolean() }))
          .default([]),
        sizes: z.record(z.string(), z.number().nullable()).default({}),
        inCourse: z.boolean().default(true),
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
    const community =
      reply.programme && cabinet
        ? await request("/api/v1/community/" + reply.programme.id)
            .then(async (r) =>
              r.ok ? communityView.parse(await r.json()) : null,
            )
            .catch(() => null)
        : null;
    const group = community?.rows.find((c) => c.kind === "group");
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
          reply.sizes,
        ),
        signIn,
        completed: reply.completed,
        markable: !standalone || reply.inCourse,
        saved: reply.saved ?? null,
        needsTelegramLink: reply.needsTelegramLink ?? false,
        fact,
        club: reply.club,
        received: reply.received[0],
        author: reply.author,
        related,
        discuss: group
          ? `<a class="discuss" href="${h(group.url ?? `/courses/${id}?published=1#community`)}"${group.url ? ' rel="noreferrer"' : ""}>${icon("discuss", 18)}Обсудить урок в группе курса</a>`
          : "",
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
    else
      res.end(
        navigatorPage(
          guides,
          cabinet,
          result,
          (await readLives(cookie).catch(() => [])).filter(
            (e) => e.courseId === result.id,
          ).length,
        ),
      );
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
