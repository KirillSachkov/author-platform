import { serveResource } from "./resource-detail.js";
import {
  libraryPath,
  componentLinks,
  libraryCommandBytes,
  libraryClientPath,
  memberClientPath,
  memberBearerPath,
  memberPath,
} from "../../packages/contracts/club-library.js";
import { serveLibrary } from "./club-library-page.js";
import { publishedResource } from "../../packages/contracts/resources.js";
import { resourcesPage } from "./resources-page.js";
import { catalogueSearch } from "./tools.js";
import { recordedLesson, recordingIn } from "./linked-recording.js";
import { renderSteps, welcomeSeen } from "./onboarding.js";
import { knowledgeCards } from "./knowledge-reader.js";
import {
  authorCourse,
  authorGuides,
  authorLive,
  movedEditor,
} from "./author-routes.js";
import {
  guideWorkspace,
  type Guide,
} from "../../packages/contracts/club-guides.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import { courseLives, livePage, liveRoute, readLives } from "./live-page.js";
import { recordingRoute } from "./live-parts.js";
import { alonePage, lessonPage, sessionPage } from "./material-page.js";
import { liveFeed } from "../../packages/contracts/live.js";
import { changedParts } from "./draft-programme.js";
import {
  authorModes,
  editorBar,
  dialog,
  field,
  handle,
  menu,
  opener,
  option,
  saveTitle,
  select,
  titleField,
} from "./author-page.js";
import {
  composeLink,
  newsCard,
  newsKind,
  newsList,
  newsRoute,
  openedNewsCookie,
} from "./announcements-page.js";
import { communityView } from "../../packages/contracts/community.js";
import { knowledgePage } from "./knowledge-page.js";
import {
  backBar,
  homeBar,
  cabinetOrNull,
  cabinetPage,
  hasSite,
  isMember,
  hero,
  outsideSite,
  knowledgeMenu,
  longDate,
  shortDate,
  lessonPolicy,
  pagePolicy,
  plural,
  type Section,
} from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { programmePage, courseMaterials } from "./learner-page.js";
import {
  courseRoute,
  courseCard,
  lessonsCount,
  courseInProgress,
} from "./course-cards.js";
import { icon, artwork, workIcon } from "./graphics.js";
import { navigatorPage, readGuides } from "./guides-page.js";
import {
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
  isDraft,
  unpublished,
} from "../../packages/contracts/programmes.js";
import { draft } from "../../packages/contracts/materials.js";
import { escapeHtml as h } from "./html.js";
import { guideSource, lessonSource } from "./lesson-source.js";
import { readJsonBody, readPostBody, readAuthorAccess } from "./auth-proxy.js";
import { sendAsset } from "./lesson-asset.js";
import { lessonContent, serveMaterials } from "./materials-page.js";
export const summaries = z.array(courseSummary);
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
    ...(cabinet && section === "knowledge"
      ? { menu: knowledgeMenu(cabinet) }
      : {}),
    bars: !hasSite(cabinet)
      ? homeBar(cabinet)
      : section === "knowledge"
        ? backBar("Знания", "/courses/library")
        : section === "courses"
          ? backBar("Курсы", "/courses")
          : homeBar(cabinet),
    body: `<div class="page narrow cpage"><div class="emptycard notice"><h1 class="bt">${h(title)}</h1>${body}</div></div>`,
    scripts: ["/learning-sign-in.js"],
  });
}
const closedReply = z.object({ club: z.literal(true) });
// A link from the bot shows its material or this, never the rest of the site.
const lonePage = (title: string, body: string) =>
  cabinetPage({
    title,
    cabinet: null,
    screen: "solo",
    body: `<div class="lwrap"><article class="lpad alone"><div class="emptycard"><h1 class="bt">${h(title)}</h1>${body}</div></article></div>`,
  });
const retry = '<a class="btn btn-pri" href="">Повторить</a>';
const byId = (cards: KnowledgeCard[]) => new Map(cards.map((c) => [c.id, c]));
export async function readWorkspace(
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
export function programmeEditor(
  courseRow: z.infer<typeof course>,
  materials: z.infer<typeof lessonInfo>[],
  guides: Guide[],
  planned: number,
) {
  const base = authorCourse(courseRow.id);
  const reader = "/courses/" + courseRow.id;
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
        : isDraft(m)
          ? '<span class="badge draft">Есть правки</span>'
          : "";
    return `<div class="erow" draggable="true" data-id="${p.id}" data-material="${m.id}">${handle(m.title)}<span class="pl" style="width: 34px; height: 34px">${workIcon(m.video || recordedLesson(m.id) ? "video" : "text", 17)}</span><a class="rt" href="${route}"><span class="rtt" style="font-size: 14.5px">${h(m.title)}</span>${p.optional ? '<span class="rts">Дополнительный материал</span>' : ""}</a>${state}${menu(`Действия с уроком «${m.title}»`, `${order}<label>Перенести в <select data-move><option value="">Выбери уровень</option><option value="root">Вне модулей</option>${modules.join("")}</select></label><label><input type="checkbox" data-optional${p.optional ? " checked" : ""}> Дополнительный материал</label>${m.released === null ? "" : composeLink(courseRow.id, m.title, `${reader}/lessons/${m.id}`)}${remove}`)}</div>`;
  };
  const cardStyle = 'class="card" style="padding: 10px 14px; margin-top: 10px"';
  let number = 0;
  const programme = courseRow.entries
    .map((e) =>
      "lessons" in e
        ? `<div ${cardStyle} draggable="true" data-id="${e.id}" data-title="${h(e.title)}"><div class="erow" style="border: 0">${handle(e.title)}<span class="mnum">${++number}</span><span class="rt"><span class="rtt">${h(e.title)}</span><span class="rts">${lessonsCount(e.lessons.length)}</span></span>${menu(`Действия с модулем «${e.title}»`, order + composeLink(courseRow.id, e.title, reader) + remove)}</div><div data-list="${e.id}">${e.lessons.map(lesson).join("")}</div><button type="button" class="addb" style="margin: 8px 0 4px" data-open-dialog="add-item" data-destination="${e.id}">${workIcon("plus", 16)}Урок или материал</button></div>`
        : lesson(e).replace(
            '<div class="erow"',
            `<div ${cardStyle.replace('class="card"', 'class="card erow"')}`,
          ),
    )
    .join("");
  const pending = unpublished(courseRow, materials);
  const changed = pending.lessons;
  const count = changed.length + (pending.programme ? 1 : 0);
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
  const settings = `<div class="card" style="display: flex; flex-direction: column; gap: 14px"><h2 class="h2">Настройки курса</h2>${settingsRow(" gold", "sign", "Навигация по курсу", navigation ? plural(navigation.draft.sections.length, ["раздел", "раздела", "разделов"]) : "Нет", `<a class="link" href="${authorGuides}${navigation ? "/" + navigation.id : ""}">${navigation ? "Изменить" : "Создать"}</a>`)}${settingsRow("", "live", "Эфиры курса", plural(planned, ["запланирован", "запланировано", "запланировано"]), `<a class="link" href="${authorLive}">Открыть</a>`)}${settingsRow("", "eye", "Страница ученика", courseRow.published ? "Опубликована" : "Не опубликована", `<a class="link" href="${reader}?published=1">Открыть</a>`)}${settingsRow("", "bell", "Объявление о курсе", "На главной и в Telegram", composeLink(courseRow.id, courseRow.title, reader, "Объявить"))}</div>`;
  const coverNames = {
    first: "Инженерия",
    sound: "Агенты",
    light: "Инженерия · зелёная",
    free: "Агенты · бордовая",
  };
  const covers = cover.options
    .map(
      (key) =>
        `<button type="button" class="cvb" data-cover="${key}" aria-pressed="${key === courseRow.cover}" aria-label="Обложка «${coverNames[key]}»">${artwork("cover-" + key)}</button>`,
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
      `<div class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">Структура программы</span><span class="rts">${pending.programme && courseRow.published ? "Есть изменения: " + changedParts(pending) : courseRow.published ? "Опубликована" : "Не опубликована"} · версия ${courseRow.version}</span></span><button type="button" class="btn sm acc" id="publish-programme">Опубликовать структуру</button></div>${
        changed.length
          ? `<div class="rows">${changed.map((m) => `<label class="row" data-material="${m.id}"><input type="checkbox" data-release data-changed data-version="${m.version}"><span class="rt"><span class="rtt">${h(m.title)}</span><span class="rts">${m.released === null ? "Черновик" : "Есть правки"}</span></span></label>`).join("")}</div><div class="edlgb"><button type="button" class="btn sm sec" id="select-drafts">Выбрать все черновики</button><button type="button" class="btn sm pri" id="publish-lessons">Выпустить выбранные уроки</button></div>`
          : '<p class="fine">Все размещённые уроки выпущены.</p>'
      }`,
    );
  return `${editorBar({ label: "Курсы", route: "/author/materials" }, state, `${authorModes(base, false)}<button type="button" class="btn sm acc" data-open-dialog="publication">Опубликовать</button>`)}<div class="pg" id="editor" data-course="${courseRow.id}" data-version="${courseRow.version}"><div class="two"><div><div class="ed"><span class="edl">обложка</span><span class="cover" style="position: relative">${artwork("cover-" + courseRow.cover)}</span><div style="display: flex; gap: 8px; margin-top: 8px"><button type="button" class="btn sm sec" data-toggle="covers" aria-expanded="false" aria-controls="covers">${workIcon("image", 16)}Заменить</button></div><div class="cvbs" id="covers" hidden>${covers}</div></div><form class="ed" style="margin-top: 18px" id="rename-programme"><span class="edl">название</span>${titleField(courseRow.title)}${saveTitle}</form><div class="sh"><h2 class="h2">Программа</h2></div><div data-list="root">${programme}</div><div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap">${opener("add-module-dialog", "plus", "Модуль")}${opener("add-item", "clip", "Материал вне модуля", 'data-destination="root"')}</div></div><div class="aside edside">${settings}</div></div>${dialogs}</div>`;
}
import { deliveryText } from "./delivery-text.js";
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
        Location: url.pathname + "?received=1",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Set-Cookie":
          "publication_" +
          url.pathname.split("/")[2] +
          "=" +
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
  const detail = /^\/courses\/resources\/([0-9a-f-]{36})$/.exec(
    url.pathname,
  )?.[1];
  const mid =
    detail && url.searchParams.has("received")
      ? url.searchParams.get("lesson")
      : /^\/(?:api\/v1\/)?lessons\/([0-9a-f-]{36})(?:\/|$)/.exec(
          url.pathname,
        )?.[1];
  const received =
    mid &&
    (url.pathname === "/lessons/" + mid || detail) &&
    url.searchParams.has("received");
  const token =
    mid &&
    req.headers.cookie
      ?.split(/;\s*/)
      .find((c) => c.startsWith("publication_" + mid + "="))
      ?.split("=")[1];
  if (received) headers.delete("cookie");
  if (
    token &&
    z.uuid().safeParse(token).success &&
    (received || url.pathname.startsWith("/api/v1/lessons/"))
  )
    headers.set(
      "cookie",
      (received || url.pathname.endsWith("/opened")
        ? ""
        : (req.headers.cookie ?? "") + "; ") +
        "publication_delivery=" +
        token,
    );
  const request = (path: string, body?: string) =>
    fetch(new URL(path, process.env.API_URL), {
      headers,
      ...(body === undefined ? {} : { method: "POST", body }),
      redirect: "error",
      signal: AbortSignal.timeout(body === undefined ? 10000 : 30000),
    });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (url.pathname.startsWith("/api/v1/")) {
    let body;
    const clientRequest =
      req.method === "POST" &&
      req.url &&
      (libraryClientPath(req.url) || memberClientPath(req.url));
    // Do not turn a mixed browser/device request into an authenticated browser
    // action by stripping Authorization at the proxy.
    if (
      (url.pathname.startsWith(libraryPath + "/") &&
        req.headers.authorization !== undefined &&
        !memberBearerPath(url.pathname)) ||
      (clientRequest &&
        ["cookie", "origin", "sec-fetch-site"].some(
          (key) => req.headers[key] !== undefined,
        ))
    ) {
      req.resume();
      res
        .writeHead(403, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: "forbidden" }));
      return;
    }
    if (clientRequest) {
      headers.delete("cookie");
      if (req.headers.authorization)
        headers.set("Authorization", req.headers.authorization);
      body = await readJsonBody(req, res, 4096);
      if (body === undefined) {
        req.resume();
        return;
      }
    } else if (
      req.method === "POST" &&
      (url.pathname === api ||
        url.pathname === api + "/club" ||
        url.pathname === api + "/club/guides" ||
        req.url === libraryPath + "/author" ||
        req.url === memberPath + "/manage" ||
        req.url === libraryPath + "/file" ||
        req.url === libraryPath + "/files" ||
        req.url === libraryPath + "/catalogue" ||
        req.url === libraryPath + "/download" ||
        req.url === libraryPath + "/select" ||
        req.url === libraryPath + "/request" ||
        url.pathname === api + "/resources" ||
        url.pathname === api + "/news-preference" ||
        url.pathname.startsWith(api + "/live/") ||
        url.pathname.endsWith("/progress") ||
        url.pathname.endsWith("/opened") ||
        url.pathname.endsWith("/bookmark"))
    ) {
      body = await readPostBody(
        req,
        res,
        req.url === libraryPath + "/author"
          ? libraryCommandBytes
          : url.pathname.startsWith(libraryPath + "/")
            ? 4096
            : 160000,
      );
      if (body === undefined) return;
    } else if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    if (req.method === "GET" && /\/assets\/[^/]+$/.test(url.pathname)) {
      await sendAsset(req, res, url.pathname + url.search, headers);
      return;
    }
    const r = await request(url.pathname + url.search, body);
    res.setHeader(
      "Content-Type",
      r.headers.get("content-type") ?? "application/json",
    );
    const policy = r.headers.get("content-security-policy");
    if (policy) res.setHeader("Content-Security-Policy", policy);
    const disposition = r.headers.get("content-disposition");
    if (disposition) res.setHeader("Content-Disposition", disposition);
    const answer = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status).end(answer);
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  if (received) res.setHeader("Referrer-Policy", "no-referrer");
  const cookie = req.headers.cookie ?? "";
  const isAuthor = async () =>
    (await readAuthorAccess(req.headers.cookie)) === 200;
  const moved = movedEditor(url);
  if (moved && (await isAuthor())) {
    res.writeHead(303, { Location: moved }).end();
    return;
  }
  const cabinet = await cabinetOrNull(req.headers.cookie);
  if (detail) {
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      url.searchParams.has("received") &&
      (!received ||
        !token ||
        !z.uuid().safeParse(mid).success ||
        url.searchParams.has("course"))
    ) {
      res.writeHead(404).end();
      return;
    }
    return serveResource(res, url, detail, received ? null : cabinet, request);
  }
  if (url.pathname.startsWith("/club-library"))
    return serveLibrary(res, url, cabinet, request);
  const elsewhere = outsideSite(cabinet, url.pathname);
  if (elsewhere) {
    res.writeHead(303, { Location: elsewhere }).end();
    return;
  }
  if (url.pathname === "/courses/resources") {
    if (!cabinet) {
      res
        .writeHead(303, {
          Location: "/account?returnTo=%2Fcourses%2Fresources",
        })
        .end();
      return;
    }
    const response = await request(api + "/resources");
    if (response.status === 403 || response.status === 401) {
      res.writeHead(303, { Location: "/" }).end();
      return;
    }
    if (!response.ok) throw new Error("Resources unavailable");
    // The author reads the library without a subscription.
    const library =
      cabinet.author || isMember(cabinet)
        ? await request(
            libraryPath + "/catalogue",
            catalogueSearch(url.searchParams),
          )
        : null;
    if (library && library.status >= 500)
      throw new Error("Library unavailable");
    res.end(
      resourcesPage(
        cabinet,
        url.searchParams,
        await response.json(),
        library?.ok ? await library.json() : null,
      ),
    );
    return;
  }
  if (
    !cabinet &&
    url.pathname === "/courses/library" &&
    url.searchParams.get("filter") === "received"
  ) {
    res
      .writeHead(303, {
        Location:
          "/account?returnTo=" +
          encodeURIComponent("/courses/library?filter=received"),
      })
      .end();
    return;
  }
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
  async function liveCourse(courseId: string) {
    const response = await request("/api/v1/courses/" + courseId).catch(
      () => null,
    );
    if (!response?.ok) return;
    const programme = learnerProgrammeReply.parse(await response.json());
    if (programme.id !== courseId || !programme.full) return;
    const [lives, guides] = await Promise.all([
      readLives(cookie).catch(() => null),
      readGuides(cookie, courseId).catch(() => []),
    ]);
    return {
      programme,
      count: lives?.filter((item) => item.courseId === courseId).length ?? null,
      guide: guides.some((item) => item.kind === "navigation"),
    };
  }
  if (url.pathname === liveRoute || url.pathname.startsWith(liveRoute + "/")) {
    if (
      url.pathname !== liveRoute &&
      !z.uuid().safeParse(url.pathname.slice(liveRoute.length + 1)).success
    ) {
      notice(404, "Эфир недоступен", "", "knowledge");
      return;
    }
    const r = await request("/api/v1" + url.pathname);
    if (!r.ok || !cabinet) {
      if (r.status === 401) enter();
      else notice(r.ok ? 503 : r.status, "Эфир недоступен", "", "knowledge");
      return;
    }
    const items = liveFeed.parse(await r.json()).items;
    const detail = url.pathname !== liveRoute;
    const event = items[0];
    const courseId =
      detail &&
      event?.id === url.pathname.slice(liveRoute.length + 1) &&
      url.searchParams.get("from") === "course"
        ? event.courseId
        : null;
    const context = courseId ? await liveCourse(courseId) : undefined;
    const recorded = items.some((e) => e.materials.length);
    const fromKnowledge = url.searchParams.get("from") === "knowledge";
    const query = context
      ? "?from=course"
      : fromKnowledge
        ? "?from=knowledge"
        : "";
    const back = context
      ? courseRoute(context.programme.id) + "&tab=lives"
      : liveRoute + (fromKnowledge ? "?from=knowledge" : "");
    // A finished session opens as its recording.
    const [recording, ...extra] = detail ? (event?.materials ?? []) : [];
    if (recording && !extra.length) {
      res.writeHead(303, { Location: recordingRoute(recording, back) }).end();
      return;
    }
    const cards = byId(recorded ? await knowledgeCards(cookie) : []);
    res.end(
      detail && event
        ? sessionPage({
            event,
            cabinet,
            back: {
              label: context ? "К эфирам курса" : "К эфирам",
              route: back,
            },
            context,
            materials: event.materials.map((material) => ({
              title: cards.get(material)?.title ?? "Материал",
              route: recordingRoute(material, url.pathname + query),
            })),
          })
        : livePage(items, cabinet, cards, fromKnowledge),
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
    if (detail && item) {
      res.setHeader("Set-Cookie", openedNewsCookie(cookie, item.id));
      // From Home the reader goes straight to the material.
      if (item.link && url.searchParams.has("open")) {
        // A header carries no letters of another alphabet, an address may.
        const target = item.link.startsWith("/")
          ? item.link
          : new URL(item.link).href;
        res.writeHead(302, { Location: target }).end();
        return;
      }
    }
    const q = url.searchParams.get("q") ?? "";
    const { cls, art, kicker } = newsKind(item ?? { link: null });
    res.end(
      cabinetPage({
        title: detail ? (item?.title ?? "Объявление") : "Объявления",
        cabinet,
        section: "home",
        bars:
          detail && url.searchParams.get("from") === "list"
            ? backBar("Объявления", newsRoute)
            : homeBar(cabinet),
        body:
          detail && item
            ? `<article class="page narrow cpage"><div class="newsart ${cls}" aria-hidden="true">${artwork("anDart-" + art)}</div><div class="mono mutc">${kicker} · ${longDate(item.publishedAt)}</div><h1 class="h1" style="margin-top: 6px">${h(item.title)}</h1><p class="body" style="white-space: pre-line">${h(item.text)}</p>${item.link ? `<a class="btn btn-acc" href="${h(item.link)}" rel="noreferrer">Открыть</a>` : ""}</article>`
            : `<div class="page cpage"><h1 class="h1">Объявления</h1>${items.length || q ? `<form class="srow" role="search"><div class="searchw">${icon("search")}<input class="search" type="search" name="q" value="${h(q)}" placeholder="Найти в объявлениях" aria-label="Поиск по объявлениям"></div></form>` : ""}${items.length ? `<div class="anw"><div class="anD news">${items.map(newsCard).join("")}</div></div>` : `<p class="empty">${q ? "Ничего не нашлось" : "Здесь появятся новости и анонсы эфиров."}</p>`}</div>`,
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
  if (draftRoute && req.headers["x-resource-bundle"] === "1") {
    if (received && !token) {
      res.writeHead(410).end();
      return;
    }
    const response = await request(
      "/api/v1" + url.pathname + "?placement=resources",
    );
    if (!response.ok) {
      res.writeHead(response.status).end();
      return;
    }
    const { material, resources } = z
      .object({
        material: draft,
        resources: z.array(publishedResource),
      })
      .parse(await response.json());
    res.end(
      lessonContent(
        material,
        "/api/v1/lessons",
        undefined,
        {},
        "reader",
        resources,
      ),
    );
    return;
  }
  const navigation = isCourse && url.pathname === `/courses/${id}/navigation`;
  const load = () =>
    request("/api/v1" + (navigation ? `/courses/${id}` : url.pathname)).catch(
      () => new Response(null, { status: 503 }),
    );
  const r =
    received && !token ? new Response(null, { status: 410 }) : await load();
  if (received && !r.ok) {
    // The link is too old, but the reader may have the material in the cabinet.
    if (cabinet && !cabinet.unavailable) {
      headers.set("cookie", cookie);
      if ((await load()).ok) {
        res.writeHead(303, { Location: url.pathname }).end();
        return;
      }
    }
    res
      .writeHead(r.status)
      .end(
        r.status >= 500
          ? lonePage("Материал временно недоступен", retry)
          : lonePage(
              "Ссылка недоступна",
              "<p>Запроси материал снова в Telegram по ссылке под роликом.</p>",
            ),
      );
    return;
  }
  // An author's link to a programme that is not published yet opens its editor.
  if (r.status === 404 && isCourse && (await isAuthor())) {
    res.writeHead(303, { Location: authorCourse(id) }).end();
    return;
  }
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
        url,
        files: [],
        history: [],
        guides: [],
        lives: [],
      }),
    );
    return;
  }
  if (!r.ok) {
    const library = url.pathname === "/courses/library";
    const bySubscription =
      r.status === 403 &&
      !isMember(cabinet) &&
      !cabinet?.unavailable &&
      closedReply.safeParse(await r.json().catch(() => null)).success;
    notice(
      r.status,
      r.status === 401
        ? library
          ? "Войди, чтобы открыть материалы"
          : url.pathname.startsWith("/lessons/")
            ? "Войди, чтобы открыть материал"
            : "Войди, чтобы открыть курс"
        : r.status === 403
          ? bySubscription
            ? "Материал открыт по подписке"
            : "Нужен доступ к курсу"
          : r.status === 404
            ? "Публикация не найдена"
            : library
              ? "Материалы временно недоступны"
              : "Курс временно недоступен",
      r.status === 401
        ? `<a class="btn btn-pri" data-learning-sign-in href="${signIn}">Войти</a>`
        : r.status >= 500
          ? '<a class="btn btn-pri" href="">Повторить</a>'
          : bySubscription
            ? '<p class="bx">Вместе с ним откроются курсы, эфиры и все материалы.</p><a class="btn btn-acc" href="/club">О подписке</a>'
            : r.status === 403
              ? '<a class="btn btn-acc" href="/offers">Предложения</a>'
              : "",
      library ? "knowledge" : "courses",
    );
    return;
  }
  const data: unknown = await r.json();
  if (!id) {
    if (cabinet?.unavailable) {
      notice(503, "Курсы временно недоступны", retry);
      return;
    }
    const mine = url.searchParams.get("mine") === "1";
    const all = cabinet?.courses ?? [];
    const complete = !mine && url.searchParams.get("completed") === "1";
    const started = all.filter(courseInProgress);
    const finished = all.filter((c) => c.progress?.completedAt);
    const cards = mine ? started : complete ? finished : all;
    const segment = (
      label: string,
      route: string,
      on: boolean,
      count: number,
    ) =>
      `<a class="segb${on ? " on" : ""}" href="${route}"${on ? ' aria-current="true"' : ""}>${label}${count ? `<small>${count}</small>` : ""}</a>`;
    const filters = [
      segment("Все", "/courses", !mine && !complete, all.length),
      segment("В процессе", "/courses?mine=1", mine, started.length),
      segment("Завершённые", "/courses?completed=1", complete, finished.length),
    ].join("");
    res.end(
      cabinetPage({
        title: "Курсы",
        cabinet,
        section: "courses",
        body: `<div class="page">${hero("Курсы", cabinet, "navigation")}${cabinet ? `<nav class="catalog-segments" aria-label="Какие курсы показать">${filters}</nav>` : ""}${
          cards.length
            ? `<div class="ccards">${cards.map(courseCard).join("")}</div>`
            : `<div class="emptycard" style="margin-top: 16px"><div class="bt">${complete ? "Пока нет завершённых курсов" : mine ? "Пока нет начатых курсов" : "Опубликованных курсов пока нет"}</div>${mine || complete ? '<a class="btn btn-pri" href="/courses">Все курсы</a>' : ""}</div>`
        }</div>`,
      }),
    );
    return;
  }
  if (url.pathname === "/courses/library") {
    if (!cabinet || cabinet.unavailable) {
      notice(503, "Кабинет временно недоступен", retry, "knowledge");
      return;
    }
    if (url.searchParams.get("view") === "collections") {
      res
        .writeHead(302, {
          Location: "/courses/library#collections",
        })
        .end();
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
        url,
        files,
        history: result.materials,
        guides,
        lives,
      }),
    );
    return;
  }
  if (url.pathname.includes("/lessons/")) {
    const reply = z
      .object({
        programme: learnerProgrammeReply.nullable().default(null),
        material: draft,
        resources: z.array(publishedResource).default([]),
        components: componentLinks.default([]),
        author: z.boolean(),
        completed: z.boolean().nullable(),
        saved: z.boolean().nullable().optional(),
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
    if (received || !hasSite(cabinet)) {
      // Only the material itself: its reader has no other page of the site.
      material.blocks = material.blocks.filter(
        (b) => b.body.kind !== "reference",
      );
      if (material.blocks.some(({ body }) => body.kind === "video"))
        res.setHeader("Content-Security-Policy", lessonPolicy);
      res.end(
        alonePage({
          title: material.title,
          about: fact?.publishedAt ? shortDate(fact.publishedAt) : "",
          content: lessonContent(
            material,
            "/api/v1/lessons",
            fact,
            reply.sizes,
            "delivery",
            reply.resources,
            reply.components,
            url.pathname + (received ? "?received=1" : ""),
          ),
          text: deliveryText(material),
          hasResources: reply.resources.length > 0,
          delivered: Boolean(received),
          own: !received && Boolean(cabinet),
        }),
      );
      return;
    }
    if (material.blocks.some(({ body }) => body.kind === "video"))
      res.setHeader("Content-Security-Policy", lessonPolicy);
    const standalone = url.pathname.startsWith("/lessons/");
    const source = lessonSource(
      url.searchParams.get("from"),
      url.pathname.startsWith("/lessons/") ? null : (id ?? null),
    );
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
    let originCourse =
      guide?.kind === "navigation" && guideCourse.success
        ? guideCourse.data
        : null;
    if (standalone && source && !originCourse) {
      const origin = new URL(source.route, "https://site.local");
      if (origin.searchParams.get("tab") === "lives")
        originCourse = origin.pathname.split("/")[2] ?? null;
      if (
        origin.pathname.startsWith(liveRoute + "/") &&
        origin.searchParams.get("from") === "course"
      ) {
        const response = await request("/api/v1" + origin.pathname).catch(
          () => null,
        );
        const event = response?.ok
          ? liveFeed.parse(await response.json()).items[0]
          : null;
        if (event?.materials.includes(material.id))
          originCourse = event.courseId;
      }
    }
    const courseContext =
      standalone && originCourse ? await liveCourse(originCourse) : undefined;
    const community =
      reply.programme && cabinet
        ? await request("/api/v1/community/" + reply.programme.id)
            .then(async (r) =>
              r.ok ? communityView.parse(await r.json()) : null,
            )
            .catch(() => null)
        : null;
    const group = community?.rows.find((c) => c.kind === "group");
    const cards =
      standalone && cabinet ? await knowledgeCards(cookie).catch(() => []) : [];
    const card = cards.find((c) => c.id === material.id);
    const recording = recordingIn(material);
    // Outside a course the recording is the material, so it comes first.
    const blocks =
      standalone && recording
        ? [recording, ...material.blocks.filter((b) => b !== recording)]
        : material.blocks;
    res.end(
      lessonPage({
        title: material.title,
        id: material.id,
        routeCourse: standalone ? null : id,
        courseContext,
        programme: reply.programme,
        cabinet,
        content: lessonContent(
          { ...material, blocks },
          standalone ? "/api/v1/lessons" : api + "/" + id + "/lessons",
          reply.programme?.materials.find((m) => m.id === material.id)?.fact ??
            fact,
          reply.sizes,
          "reader",
          reply.resources,
          reply.components,
          url.pathname,
        ),
        signIn,
        completed: reply.completed,
        markable: !standalone || reply.inCourse,
        saved: reply.saved ?? null,
        fact,
        club: reply.club,
        received: reply.received[0],
        live: card?.live ?? false,
        source: guide
          ? guideSource(
              guide,
              guideCourse.data,
              source?.route === "/club/navigation?from=knowledge",
            )
          : source,
        courses: card?.courses ?? [],
        discuss: group
          ? `<a class="discuss" href="${h(group.url ?? `/courses/${id}?published=1#community`)}"${group.url ? ' rel="noreferrer"' : ""}>${icon("discuss", 18)}Обсудить урок в группе курса</a>`
          : "",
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
        navigatorPage(guides, cabinet, {
          course: result,
          lives: (await readLives(cookie).catch(() => [])).filter(
            (e) => e.courseId === result.id,
          ).length,
        }),
      );
    return;
  }
  const tab = url.searchParams.get("tab");
  const search = {
    query: url.searchParams.get("q")?.trim() ?? "",
    topic: url.searchParams.get("topic") ?? "",
    url,
  };
  if (tab === "materials" && url.searchParams.get("fragment") === "results") {
    res.end(courseMaterials({ course: result, cabinet, ...search }));
    return;
  }
  const [lives, steps] = await Promise.all([
    cabinet ? readLives(cookie).catch(() => []) : [],
    cabinet && result.full
      ? request("/api/v1/community/" + result.id)
          .then(async (response) =>
            response.ok
              ? renderSteps(await response.json(), {
                  scope: "course",
                  seen: welcomeSeen(cookie, result.id),
                  navigation: guides.some((g) => g.kind === "navigation")
                    ? "/courses/" + result.id + "/navigation"
                    : null,
                })
              : undefined,
          )
          .catch(() => undefined)
      : undefined,
  ]);
  if (cabinet && result.full && !tab)
    res.setHeader(
      "Set-Cookie",
      openedNewsCookie(cookie, result.id, "seen_courses"),
    );
  res.end(
    programmePage({
      steps,
      course: result,
      cabinet,
      tab: tab === "materials" || tab === "lives" ? tab : "programme",
      ...search,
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
