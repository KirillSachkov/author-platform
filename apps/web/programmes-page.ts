import { livePage, liveRoute, homeLive } from "./live-page.js";
import { liveFeed } from "../../packages/contracts/live.js";
import { guideWorkspace } from "../../packages/contracts/club-guides.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import {
  authorPage,
  authorModes,
  previewBar,
  renameForm,
} from "./author-page.js";
import { publishedGuides } from "./club-guides-page.js";
import {
  newsItems,
  newsRoute,
  composeLink,
  composeNews,
} from "./announcements-page.js";
import {
  bookmarkButton,
  knowledgeList,
  knowledgeUnavailable,
} from "./knowledge-page.js";
import { cabinetHead, cabinetNavigation } from "./cabinet-shell.js";
import { programmePage, lessonPage } from "./learner-page.js";
import {
  libraryReply,
  learnerProgrammeReply,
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
import { view, serveMaterials } from "./materials-page.js";
const summaries = z.array(courseSummary);
function page(title: string, body: string, section?: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)}</title>${cabinetHead}<style>main{width:min(100%,60rem);overflow-wrap:anywhere}button,input,select{font:inherit;max-width:100%;padding:.45rem;margin:.25rem}article,fieldset{border:1px solid #abb9b1;border-radius:.4rem;padding:.65rem;margin:.65rem 0;min-width:0}img{max-width:100%}pre{white-space:pre-wrap}[data-list]{min-height:2rem;padding-bottom:.6rem}button{cursor:pointer}</style><body class="${section ? "cabinet-home" : ""}">${section ? cabinetNavigation(section) : ""}<main>${section ? "" : '<nav><a href="/courses">Курсы</a> · <a href="/account">Кабинет</a></nav>'}<h1>${h(title)}</h1>${body}<p role="status" aria-live="polite"></p></main><script type="module" src="/programmes.js"></script></html>`;
}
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
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self' https://player.kinescope.io/latest/iframe.player.js; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-src https://kinescope.io https://*.kinescope.io; frame-ancestors 'none'",
  );
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  if (url.pathname === liveRoute || url.pathname.startsWith(liveRoute + "/")) {
    if (
      url.pathname !== liveRoute &&
      !z.uuid().safeParse(url.pathname.slice(liveRoute.length + 1)).success
    ) {
      res.writeHead(404).end(page("Эфир недоступен", "", "Главная"));
      return;
    }
    const r = await request("/api/v1" + url.pathname);
    if (!r.ok) {
      if (r.status === 401) {
        res
          .writeHead(303, {
            Location: "/account?returnTo=" + encodeURIComponent(url.pathname),
          })
          .end();
        return;
      }
      res.writeHead(r.status).end(page("Эфир недоступен", "", "Главная"));
      return;
    }
    const items = liveFeed.parse(await r.json()).items;
    const isAuthor = (await readAuthorAccess(req.headers.cookie)) === 200;
    const workspace = isAuthor
      ? guideWorkspace.parse(
          await (
            await request(
              api + "/club/guides",
              JSON.stringify({ action: "list" }),
            )
          ).json(),
        )
      : null;
    res.end(
      page(
        "Эфиры",
        livePage(items, url.pathname !== liveRoute, workspace?.targets),
        "Главная",
      ),
    );
    return;
  }
  if (url.pathname === newsRoute + "/new") {
    const author = await readAuthorAccess(req.headers.cookie);
    if (author !== 200) {
      res.writeHead(author).end(page("Доступ закрыт", ""));
      return;
    }
    const r = await request(api + "?published=1");
    if (!r.ok) {
      res.writeHead(r.status).end();
      return;
    }
    const { courses } = z.object({ courses: summaries }).parse(await r.json());
    res.end(
      page(
        "Новое объявление",
        composeNews(courses, url.searchParams),
        "Главная",
      ),
    );
    return;
  }
  if (url.pathname === newsRoute || url.pathname.startsWith(newsRoute + "/")) {
    const detail = url.pathname !== newsRoute;
    const r = await request("/api/v1" + url.pathname + url.search);
    if (!r.ok) {
      res.writeHead(r.status).end(page("Объявление недоступно", "", "Главная"));
      return;
    }
    const items = newsItems(await r.json(), detail);
    const search = detail
      ? ""
      : `<form><label>Поиск по объявлениям <input type="search" name="q" value="${h(url.searchParams.get("q") ?? "")}"></label><button>Найти</button></form>`;
    res.end(
      page(
        detail ? "Объявление" : "Объявления",
        search + (items || "<p>Объявлений пока нет.</p>"),
        "Главная",
      ),
    );
    return;
  }
  const signIn =
    "/account?returnTo=" +
    encodeURIComponent(
      url.pathname +
        (url.searchParams.get("published") === "1" ? "?published=1" : ""),
    );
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
  const editing =
    id &&
    z.uuid().safeParse(id).success &&
    url.pathname === "/courses/" + id &&
    !url.searchParams.has("published") &&
    (await readAuthorAccess(req.headers.cookie)) === 200;
  const r = editing
    ? await request(api, JSON.stringify({ action: "read", courseId: id }))
    : await request("/api/v1" + url.pathname).catch(
        () => new Response(null, { status: 503 }),
      );
  if (!r.ok && url.pathname === "/courses/library" && r.status >= 500) {
    res.writeHead(r.status).end(page("Знания", knowledgeUnavailable, "Знания"));
    return;
  }
  if (!r.ok) {
    res
      .writeHead(r.status)
      .end(
        page(
          r.status === 401
            ? "Войди в кабинет"
            : r.status === 403
              ? "Нужен доступ к курсу"
              : r.status === 404
                ? "Публикация не найдена"
                : "Курс временно недоступен",
          r.status === 401
            ? `<a data-learning-sign-in href="${signIn}">Войти и продолжить</a>`
            : "",
        ),
      );
    return;
  }
  const data: unknown = await r.json();
  if (!id) {
    const index = z
      .object({ courses: summaries, author: z.boolean() })
      .parse(data);
    res.end(
      page(
        "Курсы",
        index.courses
          .map((c) => `<p><a href="/courses/${c.id}">${h(c.title)}</a></p>`)
          .join("") ||
          (index.author ? "" : "<p>Опубликованных программ пока нет.</p>"),
        "Курсы",
      ).replace(
        "</main>",
        (index.author
          ? '<form id="create-course"><label>Название курса <input name="title" required maxlength="200"></label><button>Создать программу</button></form>'
          : "") + "</main>",
      ),
    );
    return;
  }
  if (url.pathname === "/courses/library") {
    const result = libraryReply.parse(data);
    const myCourses = result.courses
      .map(
        (c) =>
          `<article><a href="/courses/${c.id}?published=1">${h(c.title)}</a>${c.continueRoute ? `<p><a href="${h(c.continueRoute)}">Продолжить курс</a></p>` : ""}</article>`,
      )
      .join("");
    const response = await request(api + "/knowledge" + url.search).catch(
      () => null,
    );
    const files = result.botFiles.filter(
      (file) =>
        url.searchParams.get("filter") !== "saved" &&
        file.title
          .toLocaleLowerCase("ru")
          .includes(
            (url.searchParams.get("q") ?? "").trim().toLocaleLowerCase("ru"),
          ),
    );
    const items = response?.ok
      ? knowledgeList(
          await response.json().catch(() => null),
          url.searchParams,
          files,
          result.materials,
        )
      : knowledgeUnavailable;
    res.end(
      page(
        "Знания",
        `${items}<details class="knowledge-account" id="courses"><summary>Мои курсы и покупки</summary><section><h2>Мои курсы</h2>${myCourses || "<p>Курсов пока нет.</p>"}</section><section id="purchases"><h2>Покупки</h2>${(result.purchases ?? []).map((o) => `<p><a href="/orders/${o.id}">${h(o.title)}</a></p>`).join("")}<p><a href="/orders">Открыть заказы и покупки</a></p></section></details>`,
        "Знания",
      ),
    );
    return;
  }
  if (editing) {
    const result = programmeDraft.parse(data);
    res.end(
      url.searchParams.get("preview") === "1"
        ? programmePage(previewProgramme(result), false, {
            previewBar: previewBar(url.pathname),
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
    const { material, author, completed, saved, needsTelegramLink, programme } =
      z
        .object({
          programme: learnerProgrammeReply.nullable().default(null),
          material: draft,
          author: z.boolean(),
          completed: z.boolean().nullable(),
          saved: z.boolean().nullable().optional(),
          needsTelegramLink: z.boolean().optional(),
        })
        .parse(data);
    const standalone = url.pathname.startsWith("/lessons/");
    const rendered = material.blocks.map((b) => {
      const content = view(
        b.body,
        material.id,
        standalone ? "/api/v1/lessons" : api + "/" + id + "/lessons",
        "/lessons",
      );
      if (b.body.kind !== "video") return content;
      return `<section id="video-${b.id}" data-recording-player data-block="${b.id}">${content}<div style="width:100%;aspect-ratio:16/9"><div data-player></div></div><p data-player-status role="status">Загрузка плеера…</p></section>`;
    });
    const mark =
      completed === null
        ? `<p><a data-learning-sign-in href="${signIn}">Войди, чтобы сохранять прогресс</a></p>`
        : `<button data-completed="${completed}" aria-pressed="${completed}">${completed ? "Урок выполнен · Снять отметку" : "Отметить урок выполненным"}</button><p data-completion-status role="status"></p>`;
    res.end(
      lessonPage(
        material.title,
        material.id,
        standalone ? null : (id ?? null),
        programme,
        (z.uuid().safeParse(url.searchParams.get("fromGuide")).success
          ? `<p><a href="${z.uuid().safeParse(url.searchParams.get("guideCourse")).success ? "/courses/" + h(url.searchParams.get("guideCourse")!) + "?published=1" : "/club"}#guide-${h(url.searchParams.get("fromGuide")!)}">Вернуться в подборку или навигатор</a></p>`
          : "") + rendered.join(""),
        (needsTelegramLink
          ? '<p>Чтобы вернуться к материалу с другого устройства, подтверди почту и привяжи Telegram в <a href="/account">личном кабинете</a>.</p>'
          : "") +
          (typeof saved === "boolean"
            ? bookmarkButton(material.id, saved)
            : !needsTelegramLink
              ? `<p><a href="${signIn}">Войти, чтобы сохранить материал</a></p>`
              : "") +
          mark +
          '<script type="module" src="/knowledge.js"></script>',
        author,
      ),
    );
    return;
  }
  const result = learnerProgrammeReply
    .extend({ author: z.boolean() })
    .parse(data);
  res.end(
    programmePage(result, result.author, {
      guides: result.full
        ? (await publishedGuides(req.headers.cookie ?? "", result.id)) +
          (await homeLive(req.headers.cookie ?? "", result.id))
        : "",
    }),
  );
}
